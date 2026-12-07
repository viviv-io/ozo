// The React side of audio capture for ozo tools: one CaptureSession per tool, fed the outputs to listen to and the
// MIDI the tool plays. The buffer listens only with the global permission AND the tool's own switch (both off by
// default, remembered per machine); MIDI is kept only with the permission. A hidden tab stops and clears it unless
// the user chose to keep listening. Pages call `useCapture(...)` and mount <CaptureBar cap={cap} />, or for a tool
// without MIDI just <CaptureMount ... /> (Mount.tsx).
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { type CaptureMeta, type CaptureResult, CaptureSession, type CaptureSink, type SaveResult } from './core';
import { type CapturePrefs, capturePrefs, midiOn, reportListening, setCapturePrefs, subscribeCapturePrefs, toolOn } from './prefs';
import { captureSinks } from './sinks';

export interface CaptureSource {
  readonly analyser: AudioNode | null;
  readonly context?: BaseAudioContext | null;
}

export interface UseCaptureOptions {
  /** The tool's id in the capture registry (sources.ts): 'demo:fm', 'generate', 'keys', 'mixer'… Pages that
   *  predate the per-tool switch leave it out and share 'engine'. */
  tool?: string;
  /** What is listened to now (an engine's output after its limiter, a bus tap). */
  sources: readonly (CaptureSource | null | undefined)[];
  /** What goes in the sidecar: engine id and public name, preset, changed params, key, tempo, genre. Read at capture. */
  describe: () => CaptureMeta;
  /** A static public page (the fm demo, the splash site): download only. */
  staticSite?: boolean;
}

export interface CaptureHandle {
  tool: string;
  prefs: CapturePrefs;
  setPrefs: (f: (p: CapturePrefs) => CapturePrefs) => void;
  /** This tool's buffer is listening. */
  on: boolean;
  held: number;
  /** Memory the buffer holds, MB. */
  megabytes: number;
  busy: boolean;
  message: { text: string; error: boolean };
  sinks: CaptureSink[];
  note: (on: boolean, note: number, velocity?: number, channel?: number) => void;
  raw: (data: ArrayLike<number>) => void;
  capture: (sink?: CaptureSink) => Promise<void>;
  session: CaptureSession;
}

export function useCapturePrefs(): [CapturePrefs, (f: (p: CapturePrefs) => CapturePrefs) => void] {
  return [useSyncExternalStore(subscribeCapturePrefs, capturePrefs, capturePrefs), setCapturePrefs];
}

/** False while the tab is hidden and the user chose to stop then. */
export function useAwake(prefs: CapturePrefs): boolean {
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  useEffect(() => {
    const f = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  return !(hidden && prefs.whenHidden === 'stop');
}

const say = (r: CaptureResult, s: SaveResult): string => {
  const kinds = r.files.map((f) => f.name.split('.').pop()).filter((x) => x !== 'json').join(' + ').toUpperCase();
  const len = typeof r.info.seconds === 'number' ? `${(r.info.seconds as number).toFixed(1)} s` : '';
  return `Kept ${len} ${kinds}${s.id ? ` as ${s.id}` : ''} in ${s.where}.`.replace(/\s+/g, ' ');
};

/** Shift+R anywhere on the page captures (taken in the capture phase, so the update chip's R never sees it). The
 *  most recently mounted tool with its buffer on wins; else the newest tool. */
const stack: { tool: string; on: () => boolean; run: () => void }[] = [];
let keyBound = false;
function bindKey(): void {
  if (keyBound || typeof document === 'undefined') return;
  keyBound = true;
  document.addEventListener('keydown', (e) => {
    if (!e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.key.toLowerCase() !== 'r' || !stack.length) return;
    if (e.target instanceof Element && e.target.closest('input, select, textarea, [contenteditable]')) return;
    e.preventDefault(); e.stopPropagation();
    const pick = [...stack].reverse().find((s) => s.on()) ?? stack[stack.length - 1]!;
    pick.run();
  }, true);
}
export function useCaptureKey(tool: string, on: () => boolean, run: () => void): void {
  const r = useRef({ on, run }); r.current = { on, run };
  useEffect(() => {
    bindKey();
    const entry = { tool, on: () => r.current.on(), run: () => r.current.run() };
    stack.push(entry);
    return () => { const i = stack.indexOf(entry); if (i >= 0) stack.splice(i, 1); };
  }, [tool]);
}

/** Every mounted capture handle, newest last, so the floating Capture tool shows the same one Shift+R would use. */
const mounted: { current: CaptureHandle }[] = [];
const mountedSubs = new Set<() => void>();
let mountedVersion = 0;
export const captureHandles = {
  /** The handle Shift+R would capture with: the newest with its buffer on, else the newest. */
  top(): CaptureHandle | null { return [...mounted].reverse().find((h) => h.current.on)?.current ?? mounted[mounted.length - 1]?.current ?? null; },
  /** The newest handle that is not the floating tool's own (pages' tools). */
  page(skip: string): CaptureHandle | null { const list = mounted.filter((h) => h.current.tool !== skip); return [...list].reverse().find((h) => h.current.on)?.current ?? list[list.length - 1]?.current ?? null; },
  version: () => mountedVersion,
  subscribe(f: () => void) { mountedSubs.add(f); return () => { mountedSubs.delete(f); }; },
};
function useMountHandle(h: CaptureHandle): void {
  const ref = useRef(h); ref.current = h;
  useEffect(() => {
    mounted.push(ref); mountedVersion++; for (const f of mountedSubs) f();
    return () => { const i = mounted.indexOf(ref); if (i >= 0) mounted.splice(i, 1); mountedVersion++; for (const f of mountedSubs) f(); };
  }, []);
}

export function useCapture({ tool = 'engine', sources, describe, staticSite }: UseCaptureOptions): CaptureHandle {
  const session = useMemo(() => new CaptureSession(), []);
  // dev only: the browser check reads the session from the console
  if (__OZO_DEV__) (globalThis as { __ozoCapture?: CaptureSession }).__ozoCapture = session;
  const [prefs, setPrefs] = useCapturePrefs();
  const awake = useAwake(prefs);
  const on = toolOn(prefs, tool) && awake;
  const [held, setHeld] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: '', error: false });
  const sinks = useMemo(() => captureSinks({ staticSite }), [staticSite]);
  const desc = useRef(describe); desc.current = describe;

  const nodes = sources.map((s) => s?.analyser ?? null);
  const ctx = sources.find((s) => s?.context)?.context ?? null;
  const key = nodes.map((n) => (n ? 1 : 0)).join('');
  // a version that moves when any node changes (a fixed-size dependency list, however many nodes there are)
  const seen = useRef<{ nodes: (AudioNode | null)[]; v: number }>({ nodes: [], v: 0 });
  if (seen.current.nodes.length !== nodes.length || nodes.some((n, i) => n !== seen.current.nodes[i])) seen.current = { nodes, v: seen.current.v + 1 };
  const nodesV = seen.current.v;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void session.setSources(nodes); session.setClock(ctx); }, [session, key, nodesV, ctx]);
  useEffect(() => { void session.setSeconds(on ? prefs.seconds : 0); }, [session, on, prefs.seconds]);
  useEffect(() => { const m = midiOn(prefs) && awake; session.midi.enabled = m; if (!m) session.midi.clear(); }, [session, prefs, awake]);
  useEffect(() => {
    const t = setInterval(() => { setHeld(session.heldSeconds()); reportListening(tool, on && session.windowSeconds ? session.bytes() : null); }, 500);
    return () => { clearInterval(t); reportListening(tool, null); };
  }, [session, tool, on]);
  useEffect(() => () => session.dispose(), [session]);

  const note = useCallback((o: boolean, n: number, v = 0.8, ch = 0) => session.logNote(o, n, v, ch), [session]);
  const raw = useCallback((d: ArrayLike<number>) => session.logMidi(d), [session]);

  const capture = useCallback(async (sink?: CaptureSink) => {
    if (busy) return;
    if (!prefs.allowed) { setMessage({ text: 'Capture is off on this device. Turn on "Allow capture" first.', error: false }); return; }
    setBusy(true);
    try {
      const r = await session.capture({ app: 'ozo', tool, ...desc.current() });
      if (!r) { setMessage({ text: on ? 'Nothing to keep yet: play something first.' : 'No MIDI played yet. Turn on this tool\'s buffer to keep the sound too.', error: false }); return; }
      const s = await (sink ?? sinks[0]!).save(r);
      setMessage({ text: say(r, s), error: false });
    } catch (e) {
      setMessage({ text: `Could not save: ${(e as Error).message}`, error: true });
    } finally { setBusy(false); }
  }, [busy, session, sinks, on, tool, prefs.allowed]);

  const handle: CaptureHandle = { tool, prefs, setPrefs, on, held, megabytes: on ? session.bytes() / 1048576 : 0, busy, message, sinks, note, raw, capture, session };
  useCaptureKey(tool, () => on, () => void capture());
  useMountHandle(handle);
  return handle;
}
