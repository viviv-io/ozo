// lopol's store, one per page load on globalThis (a hot update keeps it and the sound): the engine node, where it
// listens and plays on the bus, the sync and the transport it follows, the tracks as the rings draw them, the tapes,
// saving a loop to Staging, and MIDI learn. Every way in (the pop, the keys, MIDI, the Playground) calls this.
//
// Nothing starts audio on its own: the engine and its bus channels are made on the first press (start()).
import { legacyDbName } from '../legacy/storage';
import { MASTER, makeNode, routing, routingStarted } from '../bus';
import { encodeWav } from '../capture/core';
import type { CaptureResult } from '../capture/core';
import { captureSinks } from '../capture/sinks';
import * as captureHooks from '../capture/useCapture';
import { liveLink } from '../livelink/client';
import { MAX_TRACKS, MIN_TRACKS, PEAK_COLUMNS, barFramesAt, loopPos, type LopolCommand, type LopolReply, type Master, type Quant, type SyncMode, type TrackSnapshot } from './core';
import { createLopolNode, type LopolNode } from './node';
import { MAX_TAPES, TAPE_FORMATS, formatById, newTape, shelf, type Shelf, type Tape, type TapeFormatId } from './tapes';

/** The capture pop's buffer, when ozo has one (the capture tool's handles and its snapshot; looked up, not imported by
 *  name, so lopol builds on its own while that work lands). */
interface CaptureBuffer { on: boolean; session: { snapshot?(): Promise<{ left: Float32Array; right: Float32Array; endFrame: number; context: BaseAudioContext } | null> } }
const captureTop = (): CaptureBuffer | null =>
  (captureHooks as unknown as { captureHandles?: { top(): CaptureBuffer | null } }).captureHandles?.top() ?? null;

export const LOPOL_BUS = 'bus:lopol';
export const trackChannel = (i: number) => `lopol:t${i + 1}`;
export const DEFAULT_SEND = 'bus:reverb';
export type RetroFrom = 'input' | 'capture';

export interface TrackView extends TrackSnapshot { send: number; peaks: { lo: Float32Array; hi: Float32Array; count: number }; }

export interface LopolSnapshot {
  started: boolean;
  count: number;
  selected: number;
  tracks: TrackView[];
  /** The bus channel or bus lopol listens to. */
  input: string;
  inputs: { id: string; label: string }[];
  sendTo: string;
  sync: SyncMode;
  quant: Quant;
  /** lopol's own tempo (transport mode without Live), and the tempo in force. */
  bpm: number;
  tempo: number | null;
  /** Where the tempo comes from now, in words. */
  clock: string;
  master: Master | null;
  retroBars: number;
  retroFrom: RetroFrom;
  shelf: Shelf;
  message: { text: string; error: boolean };
  busy: boolean;
  /** The control waiting for a MIDI CC (learn), or null. */
  learning: string | null;
}

const PREFS = 'ozo.lopol.v1';
const SHELF = 'ozo.lopol.tapes.v1';
const load = <T,>(k: string, d: T): T => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return v && typeof v === 'object' ? { ...d, ...v } : d; } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* memory only */ } };

const emptyTrack = (index: number): TrackView => ({
  index, state: 'empty', len: 0, span: 0, anchor: 0, reverse: false, level: 1, mute: false, undo: 0, redo: 0, at: -1, recStart: -1, version: 0,
  send: -60, peaks: { lo: new Float32Array(PEAK_COLUMNS), hi: new Float32Array(PEAK_COLUMNS), count: 0 },
});

/* ---------- tape audio in IndexedDB (kept per tape and track; never deleted by lopol) ---------- */

interface TapeAudio { l: Float32Array; r: Float32Array; sampleRate: number; reverse: boolean }
function idb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((ok) => {
    const req = indexedDB.open('ozo.lopol', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('audio'); };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => ok(null);
  });
}
async function putAudio(key: string, v: TapeAudio | null): Promise<void> {
  const db = await idb(); if (!db) return;
  await new Promise<void>((ok) => { const tx = db.transaction('audio', 'readwrite'); if (v) tx.objectStore('audio').put(v, key); else tx.objectStore('audio').put(null, key); tx.oncomplete = () => ok(); tx.onerror = () => ok(); });
}
async function getAudio(key: string): Promise<TapeAudio | null> {
  const db = await idb(); if (!db) return null;
  const got = await new Promise<TapeAudio | null>((ok) => { const r = db.transaction('audio').objectStore('audio').get(key); r.onsuccess = () => ok((r.result as TapeAudio) ?? null); r.onerror = () => ok(null); });
  return got ?? legacyAudio(key);
}
/** Tapes saved before the codename was retired (6 Dec 2026) sit in the old database: read there, never written. */
function legacyAudio(key: string): Promise<TapeAudio | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((ok) => {
    const req = indexedDB.open(legacyDbName('ozo.lopol'));
    req.onupgradeneeded = () => { req.transaction?.abort(); }; // not there: don't create it
    req.onerror = () => ok(null);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('audio')) { db.close(); ok(null); return; }
      const r = db.transaction('audio').objectStore('audio').get(key);
      r.onsuccess = () => { ok((r.result as TapeAudio) ?? null); db.close(); }; r.onerror = () => { ok(null); db.close(); };
    };
  });
}

/* ---------- the store ---------- */

class Lopol {
  node: LopolNode | null = null;
  private subs = new Set<() => void>();
  private tap: { node: AudioNode; release(): void } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private dumps = new Map<number, (d: Extract<LopolReply, { t: 'dump' }>) => void>();
  private dumpId = 1;
  private lastSync = '';
  private ownOrigin = 0;
  snap: LopolSnapshot;

  constructor() {
    const p = load(PREFS, { count: 4, input: MASTER, sendTo: DEFAULT_SEND, sync: 'free' as SyncMode, quant: 'bar' as Quant, bpm: 120, retroBars: 2, retroFrom: 'input' as RetroFrom });
    this.snap = {
      started: false, count: Math.min(MAX_TRACKS, Math.max(MIN_TRACKS, p.count)), selected: 0,
      tracks: Array.from({ length: MAX_TRACKS }, (_, i) => emptyTrack(i)),
      input: p.input, inputs: [], sendTo: p.sendTo, sync: p.sync, quant: p.quant, bpm: p.bpm, tempo: null, clock: 'first loop sets it',
      master: null, retroBars: p.retroBars, retroFrom: p.retroFrom, shelf: shelf.parse(load(SHELF, shelf.empty())),
      message: { text: '', error: false }, busy: false, learning: null,
    };
  }

  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  get = () => this.snap;
  private set(p: Partial<LopolSnapshot>) {
    this.snap = { ...this.snap, ...p };
    const s = this.snap;
    save(PREFS, { count: s.count, input: s.input, sendTo: s.sendTo, sync: s.sync, quant: s.quant, bpm: s.bpm, retroBars: s.retroBars, retroFrom: s.retroFrom });
    if (p.shelf) save(SHELF, s.shelf);
    for (const f of this.subs) f();
  }
  say(text: string, error = false) { this.set({ message: { text, error } }); }
  private track(i: number, p: Partial<TrackView>) { const tracks = this.snap.tracks.slice(); tracks[i] = { ...tracks[i]!, ...p }; this.set({ tracks }); }

  /** The sample frame on the audio clock now (the worklet's currentFrame). */
  now(): number { const c = this.node?.context; return c ? c.currentTime * c.sampleRate : 0; }
  /** Where the playhead is in track i (0..1), or null. */
  position(i: number): number | null {
    const t = this.snap.tracks[i]!;
    if (t.span <= 0 || t.state === 'empty') return null;
    return loopPos(Math.floor(this.now()), t.anchor, t.span) / t.span;
  }
  /** While recording: how far through the bar (or the master) it is, for the ring's arc. */
  progress(i: number): number | null {
    const t = this.snap.tracks[i]!;
    if (t.state !== 'recording' || t.recStart < 0) return null;
    const unit = this.snap.master?.len ?? (this.snap.tempo ? barFramesAt(this.snap.tempo, this.node?.context.sampleRate ?? 48000) : 0);
    if (!unit) return null;
    return ((this.now() - t.recStart) % unit) / unit;
  }

  /** Make the engine and its bus channels (from a click: it may resume the audio). */
  async start(): Promise<void> {
    if (this.node) return;
    const r = routing();
    await r.resume().catch(() => {});
    r.update((g) => {
      if (!g.has(LOPOL_BUS)) g.add(makeNode(LOPOL_BUS, 'group', 'lopol'));
      for (let i = 0; i < MAX_TRACKS; i++) if (!g.has(trackChannel(i))) { g.ensureChannel(trackChannel(i), `lopol ${i + 1}`, 'other'); g.route(trackChannel(i), LOPOL_BUS); }
    });
    const node = createLopolNode(r.ctx, this.snap.count);
    this.node = node;
    node.on((m) => this.reply(m));
    for (let i = 0; i < MAX_TRACKS; i++) node.outs[i]!.connect(r.inputOf(trackChannel(i))!);
    this.ownOrigin = this.now();
    this.listen(this.snap.input);
    this.applyCharacter();
    this.readSends();
    this.set({ started: true, inputs: this.inputChoices() });
    this.pushSync();
    this.timer ??= setInterval(() => this.tick(), 250);
    r.subscribe(() => { this.set({ inputs: this.inputChoices() }); this.readSends(); });
  }

  private reply(m: LopolReply) {
    if (m.t === 'track') {
      const prev = this.snap.tracks[m.track.index]!;
      this.track(m.track.index, { ...m.track });
      if (prev.state !== m.track.state && m.track.state === 'empty') this.track(m.track.index, { peaks: emptyTrack(0).peaks });
    } else if (m.t === 'peaks') {
      this.track(m.i, { peaks: { lo: m.lo, hi: m.hi, count: m.count ?? m.lo.length } });
    } else if (m.t === 'master') {
      this.set({ master: m.master, ...(this.snap.sync === 'free' ? { tempo: m.master?.bpm ?? null, clock: m.master ? `from the first loop (${m.master.bars} bar${m.master.bars > 1 ? 's' : ''})` : 'first loop sets it' } : {}) });
    } else if (m.t === 'dump') {
      const f = m.id !== undefined ? this.dumps.get(m.id) : undefined;
      if (f) { this.dumps.delete(m.id!); f(m); }
    } else if (m.t === 'info') this.say(m.text);
  }

  /** Every bus channel and bus but lopol's own, as input choices. */
  inputChoices(): { id: string; label: string }[] {
    if (!routingStarted()) return [{ id: MASTER, label: 'Master' }];
    return routing().graph.nodes.filter((n) => n.id !== LOPOL_BUS && !n.id.startsWith('lopol:')).map((n) => ({ id: n.id, label: n.id === MASTER ? 'Master (includes lopol: resample)' : n.name }));
  }
  listen(id: string): void {
    if (this.tap && this.node) { try { this.tap.node.disconnect(this.node.input); } catch { /* gone */ } this.tap.release(); this.tap = null; }
    this.set({ input: id });
    if (!this.node) return;
    const t = routing().tap(id, 'post');
    if (!t) { this.say(`Can't hear ${id}: it isn't on the bus`, true); return; }
    t.node.connect(this.node.input);
    this.tap = t;
  }

  /* ---------- sync and the transport ---------- */

  private transport(): { bpm: number; origin: number; clock: string } | null {
    const sr = this.node?.context.sampleRate ?? 48000;
    const f = liveLink.read();
    if (f.linked && f.playing && f.tempo > 0) {
      const bar = barFramesAt(f.tempo, sr);
      return { bpm: f.tempo, origin: Math.round(this.now() - f.barPhase * bar), clock: `Live at ${f.tempo.toFixed(1)} BPM` };
    }
    return { bpm: this.snap.bpm, origin: Math.round(this.ownOrigin), clock: `lopol's own clock at ${this.snap.bpm} BPM` };
  }
  private pushSync(): void {
    if (!this.node) return;
    const s = this.snap;
    let sync: LopolCommand;
    if (s.sync === 'transport') {
      const t = this.transport()!;
      const bar = barFramesAt(t.bpm, this.node.context.sampleRate);
      // keep the origin steady: only move it when it drifts more than 5 ms from where it was
      const key = `${t.bpm.toFixed(3)}|${Math.round(t.origin / (this.node.context.sampleRate * 0.005))}`;
      if (key === this.lastSync && s.tempo === t.bpm) return;
      this.lastSync = key;
      sync = { t: 'sync', sync: { mode: 'transport', quant: s.quant, barFrames: bar, origin: t.origin, beatsPerBar: 4 } };
      if (s.tempo !== t.bpm || s.clock !== t.clock) this.set({ tempo: t.bpm, clock: t.clock });
    } else {
      this.lastSync = '';
      sync = { t: 'sync', sync: { mode: 'free', quant: s.quant } };
      this.set({ tempo: s.master?.bpm ?? null, clock: s.master ? `from the first loop (${s.master.bars} bar${s.master.bars > 1 ? 's' : ''})` : 'first loop sets it' });
    }
    this.node.send(sync);
  }
  private tick(): void { if (this.snap.sync === 'transport') this.pushSync(); }
  setSync(sync: SyncMode) { this.set({ sync }); if (sync === 'transport') this.ownOrigin = this.now(); this.lastSync = ''; this.pushSync(); }
  setQuant(quant: Quant) { this.set({ quant }); this.lastSync = ''; this.pushSync(); }
  setBpm(bpm: number) { this.set({ bpm: Math.min(240, Math.max(40, Math.round(bpm * 10) / 10)) }); this.lastSync = ''; this.pushSync(); }
  setCount(n: number) { const count = Math.min(MAX_TRACKS, Math.max(MIN_TRACKS, Math.round(n))); this.set({ count, selected: Math.min(this.snap.selected, count - 1) }); this.node?.send({ t: 'tracks', n: count }); }
  select(i: number) { if (i >= 0 && i < this.snap.count) this.set({ selected: i }); }
  setRetro(p: { bars?: number; from?: RetroFrom }) { this.set({ ...(p.bars ? { retroBars: p.bars } : {}), ...(p.from ? { retroFrom: p.from } : {}) }); }

  /* ---------- track buttons (i defaults to the selected track) ---------- */

  private async cmd(m: LopolCommand) { await this.start(); this.node!.send(m); }
  private sel(i?: number) { return i ?? this.snap.selected; }
  rec(i?: number) { void this.cmd({ t: 'rec', i: this.sel(i) }); }
  playStop(i?: number) { const k = this.sel(i), s = this.snap.tracks[k]!.state; void this.cmd(s === 'playing' || s === 'overdub' || s === 'recording' || s === 'armed' ? { t: 'stop', i: k } : { t: 'play', i: k }); }
  play(i?: number) { void this.cmd({ t: 'play', i: this.sel(i) }); }
  stop(i?: number) { void this.cmd({ t: 'stop', i: this.sel(i) }); }
  clear(i?: number) { void this.cmd({ t: 'clear', i: this.sel(i) }); }
  undo(i?: number) { void this.cmd({ t: 'undo', i: this.sel(i) }); }
  redo(i?: number) { void this.cmd({ t: 'redo', i: this.sel(i) }); }
  half(i?: number) { void this.cmd({ t: 'half', i: this.sel(i) }); }
  double(i?: number) { void this.cmd({ t: 'double', i: this.sel(i) }); }
  reverse(i?: number) { void this.cmd({ t: 'reverse', i: this.sel(i) }); }
  mute(i?: number) { void this.cmd({ t: 'mute', i: this.sel(i) }); }
  level(v: number, i?: number) { const k = this.sel(i); this.track(k, { level: v }); void this.cmd({ t: 'level', i: k, v }); }
  playAll() { void this.cmd({ t: 'playAll' }); }
  stopAll() { void this.cmd({ t: 'stopAll' }); }

  /** The track's send to the chosen bus, in dB (-60 is off). */
  send(db: number, i?: number) {
    const k = this.sel(i);
    this.track(k, { send: db });
    if (!this.node) return;
    routing().update((g) => { if (db <= -60) g.unsend(trackChannel(k), this.snap.sendTo); else g.send(trackChannel(k), this.snap.sendTo, { db, pre: false, on: true }); });
  }
  setSendTo(id: string) {
    const was = this.snap.sendTo;
    this.set({ sendTo: id });
    if (!this.node) return;
    routing().update((g) => { for (let i = 0; i < MAX_TRACKS; i++) { const s = g.get(trackChannel(i))?.sends.find((x) => x.to === was); g.unsend(trackChannel(i), was); if (s) g.send(trackChannel(i), id, { db: s.db, pre: false, on: true }); } });
  }
  private readSends() {
    if (!this.node) return;
    const g = routing().graph;
    const tracks = this.snap.tracks.map((t, i) => { const db = g.get(trackChannel(i))?.sends.find((s) => s.to === this.snap.sendTo)?.db ?? -60; return db === t.send ? t : { ...t, send: db }; });
    if (tracks.some((t, i) => t !== this.snap.tracks[i])) this.set({ tracks });
  }

  /** Loop what I just played: the last N bars of lopol's input (or of the capture buffer) onto the track. */
  async retro(i?: number) {
    const k = this.sel(i);
    await this.start();
    const { retroBars: bars, retroFrom } = this.snap;
    if (retroFrom === 'input') { this.node!.send({ t: 'retro', i: k, bars }); return; }
    const cap = captureTop();
    if (!cap || !cap.on || !cap.session.snapshot) { this.say('The capture buffer is off: turn it on in the capture pop, or take it from lopol\'s input', true); return; }
    const snap = await cap.session.snapshot();
    if (!snap) { this.say('Nothing in the capture buffer yet', true); return; }
    const same = snap.context === this.node!.context;
    this.node!.send({ t: 'load', i: k, l: snap.left, r: snap.right, ...(same ? { endFrame: snap.endFrame } : {}), bars }, [snap.left.buffer, snap.right.buffer]);
    this.say(`Took ${bars} bar${bars > 1 ? 's' : ''} from the capture buffer${same ? '' : ' (on another clock: placed on the next bar)'}`);
  }

  /** A track's audio as it plays (half and double applied), or null when empty. */
  async dump(i: number): Promise<TapeAudio | null> {
    if (!this.node || this.snap.tracks[i]!.len <= 0) return null;
    const id = this.dumpId++;
    const d = await new Promise<Extract<LopolReply, { t: 'dump' }>>((ok) => { this.dumps.set(id, ok); this.node!.send({ t: 'dump', i, id }); });
    return d.span > 0 ? { l: d.l, r: d.r, sampleRate: d.sampleRate, reverse: d.reverse } : null;
  }

  /** Save the track's loop to Staging as a capture (the dev server), or Keep in the Library (a built ozo). */
  async saveLoop(i?: number) {
    const k = this.sel(i);
    const a = await this.dump(k);
    if (!a) { this.say('Nothing on that track to save'); return; }
    this.set({ busy: true });
    try {
      const l = a.reverse ? a.l.slice().reverse() : a.l, r = a.reverse ? a.r.slice().reverse() : a.r;
      const tape = this.loadedTape();
      const fmt = formatById(tape?.format ?? 'clean');
      const when = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const base = `lopol loop ${k + 1} ${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}${pad(when.getMinutes())}${pad(when.getSeconds())}`;
      const seconds = l.length / a.sampleRate;
      const tempo = this.snap.tempo;
      const info: Record<string, unknown> = {
        kind: 'capture', app: 'ozo', tool: 'lopol', source: { id: 'lopol', name: 'lopol' }, preset: `track ${k + 1}`, changed: {},
        key: null, tempo, genre: null, tags: ['capture', 'lopol', 'loop', `tape-${fmt.id}`], capturedAt: when.toISOString(),
        audio: true, seconds: Number(seconds.toFixed(3)), sampleRate: a.sampleRate, bits: 24, channels: 2, loop: true,
        bars: tempo ? Number((seconds / ((60 * 4) / tempo)).toFixed(2)) : null, reversed: a.reverse,
        tape: tape ? { name: tape.name, format: fmt.name, note: 'saved dry: the tape character plays on lopol\'s bus' } : null, input: this.snap.input,
      };
      const r0: CaptureResult = { base, info, files: [
        { name: `${base}.wav`, type: 'audio/wav', data: encodeWav({ left: l, right: r, sampleRate: a.sampleRate }) },
        { name: `${base}.json`, type: 'application/json', data: new TextEncoder().encode(JSON.stringify(info, null, 2)) },
      ] };
      const sink = captureSinks()[0]!;
      const s = await sink.save(r0);
      this.say(`Saved loop ${k + 1} (${seconds.toFixed(1)} s)${s.id ? ` as ${s.id}` : ''} in ${s.where}.`);
    } catch (e) { this.say(`Could not save: ${(e as Error).message}`, true); }
    finally { this.set({ busy: false }); }
  }

  /** The loop for the trim view (as it plays, reverse applied). */
  async trim(i: number): Promise<{ l: Float32Array; r: Float32Array; seconds: number } | null> {
    const a = await this.dump(i); if (!a) return null;
    const l = a.reverse ? a.l.slice().reverse() : a.l, r = a.reverse ? a.r.slice().reverse() : a.r;
    return { l, r, seconds: l.length / a.sampleRate };
  }
  /** Crop the loop to start..end, playing from the loop marker, with the fade in and out (undo brings it back). */
  async applyTrim(i: number, m: { start: number; loop: number; end: number; fade: number }): Promise<void> {
    const c = await this.trim(i); if (!c) return;
    const n = c.l.length, a = Math.floor(m.start * n), b = Math.max(a + 16, Math.floor(m.end * n)), lp = Math.min(b - 1, Math.max(a, Math.floor(m.loop * n)));
    const len = b - a, f = Math.min(Math.floor(len / 2), Math.floor(m.fade * n));
    const l = new Float32Array(len), r = new Float32Array(len);
    for (let k = 0; k < len; k++) {
      const src = a + k, w = f > 0 ? Math.min(1, k / f, (len - 1 - k) / f) : 1;
      const dst = (k - (lp - a) + len) % len;
      l[dst] = c.l[src]! * w; r[dst] = c.r[src]! * w;
    }
    this.node!.send({ t: 'load', i, l, r, reverse: false }, [l.buffer, r.buffer]);
    this.say(`Trimmed loop ${i + 1} to ${(len / this.node!.context.sampleRate).toFixed(2)} s`);
  }

  /* ---------- tapes ---------- */

  loadedTape(): Tape | null { const s = this.snap.shelf; return s.tapes.find((t) => t.id === s.loaded) ?? null; }
  private applyCharacter(): void {
    if (!this.node) return;
    const fmt = formatById(this.loadedTape()?.format ?? 'clean');
    routing().update((g) => {
      const n = g.get(LOPOL_BUS); if (!n) return;
      for (const s of n.inserts.filter((x) => x.type === 'fx.rack')) g.removeInsert(LOPOL_BUS, s.id);
      if (fmt.rack.slots.length) g.addInsert(LOPOL_BUS, 'fx.rack', structuredClone(fmt.rack));
    });
  }
  /** Write the deck's tracks onto the loaded tape. */
  async saveTape(): Promise<void> {
    const t = this.loadedTape(); if (!t || !this.node) return;
    const tracks: number[] = [];
    for (let i = 0; i < this.snap.count; i++) { const a = await this.dump(i); await putAudio(`${t.id}:${i}`, a); if (a) tracks.push(i); }
    for (let i = this.snap.count; i < MAX_TRACKS; i++) await putAudio(`${t.id}:${i}`, null);
    this.set({ shelf: shelf.update(this.snap.shelf, t.id, { tracks, bpm: this.snap.tempo, savedAt: Date.now() }) });
    this.say(`Saved the deck onto ${t.name}`);
  }
  private async clearDeck() { for (let i = 0; i < MAX_TRACKS; i++) if (this.snap.tracks[i]!.state !== 'empty') this.node?.send({ t: 'clear', i }); }
  /** A blank tape in a format, loaded (the deck's tracks go onto the tape that was in, first). */
  async newTape(format: TapeFormatId = 'clean'): Promise<void> {
    if (shelf.live(this.snap.shelf).length >= MAX_TAPES) { this.say(`The rack holds ${MAX_TAPES} tapes: erase one first (it goes to Rejected)`, true); return; }
    await this.start();
    if (this.loadedTape()) await this.saveTape();
    await this.clearDeck();
    const id = `tape-${Date.now().toString(36)}`;
    const n = shelf.live(this.snap.shelf).length + 1;
    this.set({ shelf: shelf.load(shelf.add(this.snap.shelf, newTape(id, format, Date.now(), `${formatById(format).name} ${n}`)), id) });
    this.applyCharacter();
    this.say(`New tape: ${formatById(format).name}`);
  }
  async loadTape(id: string): Promise<void> {
    if (this.snap.shelf.loaded === id) return;
    await this.start();
    if (this.loadedTape()) await this.saveTape();
    await this.clearDeck();
    this.set({ shelf: shelf.load(this.snap.shelf, id) });
    const t = this.loadedTape(); if (!t) return;
    let n = 0;
    for (let i = 0; i < MAX_TRACKS; i++) {
      const a = await getAudio(`${t.id}:${i}`);
      if (!a || i >= this.snap.count) continue;
      const l = a.l.slice(), r = a.r.slice();
      this.node!.send({ t: 'load', i, l, r, reverse: a.reverse }, [l.buffer, r.buffer]); n++;
    }
    this.applyCharacter();
    this.say(`Loaded ${t.name}${n ? ` (${n} loop${n > 1 ? 's' : ''})` : ' (blank)'}`);
  }
  async eject(): Promise<void> {
    const t = this.loadedTape(); if (!t) return;
    await this.saveTape();
    await this.clearDeck();
    this.set({ shelf: shelf.eject(this.snap.shelf) });
    this.applyCharacter();
    this.say(`Ejected ${t.name}; its loops are kept on it`);
  }
  renameTape(id: string, name: string) { this.set({ shelf: shelf.rename(this.snap.shelf, id, name) }); }
  setFormat(id: string, format: TapeFormatId) { this.set({ shelf: shelf.setFormat(this.snap.shelf, id, format) }); if (this.snap.shelf.loaded === id) this.applyCharacter(); }
  /** Erase: the tape goes to Rejected with its audio kept; nothing is deleted. */
  async eraseTape(id: string): Promise<void> {
    const t = this.snap.shelf.tapes.find((x) => x.id === id); if (!t) return;
    if (this.snap.shelf.loaded === id) { await this.saveTape(); await this.clearDeck(); }
    this.set({ shelf: shelf.erase(this.snap.shelf, id) });
    this.applyCharacter();
    this.say(`${t.name} moved to Rejected (kept; put it back any time)`);
  }
  restoreTape(id: string) { this.set({ shelf: shelf.restore(this.snap.shelf, id) }); }

  setLearning(key: string | null) { this.set({ learning: key }); }
}

const G = globalThis as { __ozoLopol?: Lopol };
export const lopol: Lopol = (G.__ozoLopol ??= new Lopol());
export const LOPOL_FORMATS = TAPE_FORMATS;
