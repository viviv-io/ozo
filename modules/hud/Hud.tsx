// The mini performance HUD: a small dockable overlay (a corner or floating), collapsible to a one-line strip, that
// remembers where it was. Portable: it takes its sources as props (BusHooks, an optional machine reader) and keeps
// its layout under a storage key; it imports nothing from the app.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AudioStatsCollector, AudioStatsReadout, DockPanel, Kbd, Meter, type DockSide, type DockState } from 'maia-ui';
import { HudCollector, type BusHooks } from './probes';
import {
  dropTone, driftTone, fpsTone, loadTone, lufsText, lufsTone, mb, memTone, ms, overallTone, pct, stripLine,
  type Snapshot, type Tone,
} from './stats';

export type Machine = NonNullable<Snapshot['machine']> & { cores?: number };

// ---------- the open flag and layout, per machine ----------

export interface HudLayout { open: boolean; side: DockSide; state: DockState; at?: { x: number; y: number } }
const KEY = 'ozo.hud.v1';
const DEFAULT: HudLayout = { open: false, side: 'bottom-right', state: 'open' };
const G = globalThis as { __ozoHud?: { v: HudLayout; subs: Set<() => void> } };
const store = G.__ozoHud ??= { v: (() => { try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return DEFAULT; } })(), subs: new Set() };
export const hud = {
  get: () => store.v,
  set(p: Partial<HudLayout>) { store.v = { ...store.v, ...p }; try { localStorage.setItem(KEY, JSON.stringify(store.v)); } catch { /* memory only */ } for (const f of store.subs) f(); },
  toggle() { hud.set({ open: !store.v.open }); },
  /** Strip or panel (opens it first when hidden). */
  fold() { hud.set(store.v.open ? { state: store.v.state === 'tab' ? 'open' : 'tab' } : { open: true, state: 'tab' }); },
  subscribe(f: () => void) { store.subs.add(f); return () => { store.subs.delete(f); }; },
};
export const useHud = () => useSyncExternalStore(hud.subscribe, hud.get);

// ---------- the overlay ----------

const Dot = ({ tone }: { tone: Tone }) => <span className={`hud-dot hud-${tone}`} aria-hidden="true" />;
function Row({ label, value, tone, hint }: { label: string; value: string; tone: Tone; hint?: string }) {
  return <div className="hud-row" title={hint}><Dot tone={tone} /><span className="hud-k">{label}</span><span className="hud-v">{value}</span></div>;
}

export interface HudProps {
  bus: BusHooks;
  /** Machine readings (a loopback dev route); omit to leave the Machine section out. */
  machine?: () => Promise<Machine | null>;
  /** The toggle's chord, shown in the header. */
  chord?: string;
  /** Extra controls in the header (the app's Performance mode toggle). */
  actions?: ReactNode;
  refreshMs?: number;
}

export function Hud({ bus, machine, chord, actions, refreshMs = 500 }: HudProps) {
  const layout = useHud();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [mach, setMach] = useState<Machine | null>(null);
  const base = useRef<number | null>(null);
  const collector = useMemo(() => new HudCollector(bus), [bus]);
  // The power-user readout (maia-ui, shared with viviv.io and ozo fm): the audio facts, downloads, memory and the
  // measured status lines. It reads the bus's context and loudness and the voices this HUD already collects.
  const voices = useRef<{ v: number; e: number }>({ v: 0, e: 0 });
  const stats = useMemo(() => new AudioStatsCollector({
    context: () => bus.context(),
    lufs: () => { const l = bus.loudness()?.read(); return l ? l.shortTerm : null; },
    voices: () => voices.current.v,
    engines: () => voices.current.e,
  }), [bus]);

  useEffect(() => {
    if (!layout.open) return;
    collector.start(); base.current = null;
    const t = setInterval(() => setSnap(collector.snapshot()), refreshMs);
    let alive = true;
    const pull = async () => { if (!machine) return; try { const m = await machine(); if (alive) setMach(m); } catch { if (alive) setMach(null); } };
    void pull();
    const tm = machine ? setInterval(pull, 2000) : 0;
    return () => { alive = false; clearInterval(t); if (tm) clearInterval(tm); collector.stop(); };
  }, [layout.open, collector, machine, refreshMs]);

  if (!layout.open) return null;
  const s: Snapshot | null = snap ? { ...snap, machine: mach } : null;
  if (s) voices.current = { v: s.voices.reduce((n, v) => n + v.voices, 0), e: s.voices.length };
  const drops = s ? s.audio.dropouts + (s.audio.underruns ?? 0) : 0;
  if (s && base.current === null) base.current = drops;
  const fresh = drops - (base.current ?? drops);
  const tone = s ? overallTone(s, fresh) : 'idle';

  return (
    <DockPanel className="hud" title={<><Dot tone={tone} /> Performance</>} tabLabel={<Dot tone={tone} />}
      strip={s ? stripLine(s) : 'starting…'} side={layout.side} state={layout.state} at={layout.at} edges={false}
      sides={['bottom-right', 'bottom-left', 'top-left', 'top-right', 'floating']}
      onSide={(side) => hud.set({ side })} onState={(state) => hud.set({ state })} onMove={(at) => hud.set({ at })}
      onClose={() => hud.set({ open: false })} tools={<>{actions}{chord ? <Kbd chord={chord} /> : null}</>}>
      {!s ? <p className="hud-note">Reading…</p> : (
        <div className="hud-grid" aria-live="off">
          <section aria-label="Audio thread">
            <h4>Audio</h4>
            <Row label="Load" value={s.audio.source === 'none' ? 'no audio yet' : `${pct(s.audio.load)}${s.audio.source === 'drift' ? ' (clock)' : ''}`} tone={loadTone(s.audio.load)}
              hint={s.audio.source === 'capacity' ? 'The browser’s own render-capacity figure' : 'Only the clock drift is available in this browser'} />
            {s.audio.load != null && <Meter value={s.audio.load} label="Audio load" />}
            <Row label="Clock drift" value={s.audio.drift == null ? '–' : `${(s.audio.drift * 1000).toFixed(1)} ms/s`} tone={driftTone(s.audio.drift)} hint="Audio time lost against the wall clock each second; below zero means dropouts" />
            <Row label="Dropouts" value={`${fresh} since open${s.audio.underruns != null ? ` · ${s.audio.underruns} underruns` : ''}`} tone={dropTone(fresh)} />
            <Row label="Latency" value={ms(s.audio.latencyMs)} tone={s.audio.latencyMs == null ? 'idle' : 'ok'} hint={`${s.audio.contexts} audio context${s.audio.contexts === 1 ? '' : 's'}`} />
          </section>
          <section aria-label="Main thread">
            <h4>Page</h4>
            <Row label="Frame rate" value={s.main.fps == null ? '–' : `${Math.round(s.main.fps)} fps · worst ${ms(s.main.worstFrame)}`} tone={fpsTone(s.main.fps)} />
            <Row label="Long tasks" value={`${s.main.longTasks} in 10 s${s.main.longest ? ` · longest ${ms(s.main.longest)}` : ''}`} tone={s.main.busy > 0.2 ? 'bad' : s.main.longTasks ? 'warn' : 'ok'} />
            <Row label="Memory" value={s.memory.used == null ? 'not reported here' : `${mb(s.memory.used)} of ${mb(s.memory.limit)}`} tone={memTone(s.memory.used, s.memory.limit)} />
          </section>
          <section aria-label="Voices and loudness">
            <h4>Sound</h4>
            {s.voices.length ? s.voices.map((v, i) => <Row key={i} label={v.name} value={`${v.voices} voice${v.voices === 1 ? '' : 's'} · ${v.held} held`} tone={v.voices ? 'ok' : 'idle'} />)
              : <Row label="Voices" value="no engine playing" tone="idle" />}
            <Row label="Bus loudness" value={s.lufs ? `M ${lufsText(s.lufs.momentary)} · S ${lufsText(s.lufs.shortTerm)} LUFS` : 'bus not started'} tone={lufsTone(s.lufs?.shortTerm ?? null)} hint="Approximate (BS.1770 K-weighting); streaming sits near -14 LUFS" />
          </section>
          <section aria-label="Under the hood" className="hud-wide">
            <h4>Under the hood</h4>
            <AudioStatsReadout collector={stats} active={layout.open} title="Audio facts" />
          </section>
          {machine && (
            <section aria-label="This machine">
              <h4>Machine</h4>
              {!mach ? <Row label="Machine" value="not reachable" tone="idle" /> : <>
                <Row label="CPU" value={`${mach.cpu == null ? '–' : Math.round(mach.cpu)}% · load ${mach.load.map((x) => x.toFixed(1)).join(' ')}`} tone={loadTone(mach.cpu == null ? null : mach.cpu / 100)} />
                {mach.cpu != null && <Meter value={mach.cpu / 100} label="Machine CPU" />}
                <Row label="GPU" value={mach.gpu == null ? 'not reported' : `${mach.gpu}%`} tone={loadTone(mach.gpu == null ? null : mach.gpu / 100)} />
                <Row label="Memory" value={`${mb(mach.memUsed)} of ${mb(mach.memTotal)}`} tone={memTone(mach.memUsed, mach.memTotal)} />
                {mach.streams.length ? mach.streams.map((st) => <Row key={st.name} label={st.name} value={`${st.state} · ${st.cpu}% cpu`} tone={st.state === 'recording' || st.state === 'live' ? 'ok' : st.state === 'stalled' ? 'bad' : 'warn'} />)
                  : <Row label="Streams" value="none running" tone="idle" />}
              </>}
            </section>
          )}
        </div>
      )}
    </DockPanel>
  );
}
