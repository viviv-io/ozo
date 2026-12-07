// lopol's engine, the portable core: 4 to 8 loop tracks on one sample clock, no Web Audio (the worklet wraps it, the
// tests drive it with plain arrays). Every time is an absolute frame on the audio clock (AudioWorklet's currentFrame).
//
// - A track records, then plays its loop for ever in phase with its anchor (the frame its start sits on), so tracks
//   never drift: a loop's position is (frame - anchor) mod span, worked out fresh every sample.
// - Sync: in free mode the first loop sets the length (the master) and the grid (its bars, from a sensible tempo); in
//   transport mode the page sends the grid (bar length and where a bar starts) from ozo's transport. With a grid and
//   quantise on, a recording starts on the next bar (or beat) and its length rounds to whole bars (or beats); press a
//   hair late and it starts on the bar just gone, from the input history.
// - Overdub adds the input at the playhead (soft-clipped, never louder than 2). Undo and redo go back and forth through
//   up to UNDO_DEPTH layers per track (a record, an overdub pass, clear, half, double, retro, load).
// - Half and double change the span (half plays the first half; double repeats it, and an overdub then writes both
//   copies for real). Reverse plays (and overdubs) the same loop backwards, still in phase.
// - Retro: the main input always runs into a look-back history; "loop what I just played" takes its last N bars,
//   ending on the bar line just gone, and plays it at once in phase.
// - Click-free: play, stop, mute and level ramp over about 5 ms; a recording's seam is crossfaded with the audio that
//   came just before its start (main input) or faded over 2 ms (a track's own input).

export const MIN_TRACKS = 4;
export const MAX_TRACKS = 8;
export const UNDO_DEPTH = 4;
export const HISTORY_SECONDS = 40;
export const MAX_LOOP_SECONDS = 60;
export const PEAK_COLUMNS = 256;
const SEAM_SECONDS = 0.008;
const OWN_FADE_SECONDS = 0.002;
const RAMP_SECONDS = 0.005;
/** A press this soon after a bar line (and under an eighth of the unit) starts on that bar, from the history. */
const GRACE_SECONDS = 0.08;

export type TrackState = 'empty' | 'armed' | 'recording' | 'playing' | 'overdub' | 'stopped';
export type SyncMode = 'free' | 'transport';
export type Quant = 'off' | 'beat' | 'bar';

export interface SyncSpec {
  mode: SyncMode;
  quant: Quant;
  /** Transport mode: frames in one bar, the frame a bar starts on, beats in a bar. */
  barFrames?: number;
  origin?: number;
  beatsPerBar?: number;
}

export interface Grid { origin: number; bar: number; beats: number }
export interface Master { len: number; anchor: number; bars: number; bpm: number }

/* ---------- time maths (pure) ---------- */

/** The first boundary at or after `now` on a grid of `unit` frames from `origin`. */
export function nextBoundary(now: number, origin: number, unit: number): number {
  if (!(unit > 0)) return now;
  return origin + Math.ceil((now - origin) / unit - 1e-9) * unit;
}
/** The last boundary at or before `now`. */
export function prevBoundary(now: number, origin: number, unit: number): number {
  if (!(unit > 0)) return now;
  return origin + Math.floor((now - origin) / unit + 1e-9) * unit;
}

/** A recorded length rounded to the grid: whole units, or a half or quarter unit when it is clearly shorter than one. */
export function roundLength(raw: number, unit: number): number {
  if (!(unit > 0)) return Math.max(1, Math.round(raw));
  if (raw < unit * 0.75) {
    const half = unit / 2, quarter = unit / 4;
    return Math.round(Math.abs(raw - half) <= Math.abs(raw - quarter) ? half : quarter);
  }
  return Math.round(Math.max(1, Math.round(raw / unit)) * unit);
}

/** A free loop's bars and tempo: the bar count (1, 2, 4, 8 or 16) that puts the tempo nearest 120, between 70 and 180. */
export function tempoFromLength(frames: number, sampleRate: number, beatsPerBar = 4): { bars: number; bpm: number } {
  const sec = frames / sampleRate;
  let best = { bars: 1, bpm: (60 * beatsPerBar) / sec };
  for (const bars of [1, 2, 4, 8, 16]) {
    const bpm = (60 * beatsPerBar * bars) / sec;
    if (bpm < 70 || bpm > 180) continue;
    if (best.bpm < 70 || best.bpm > 180 || Math.abs(bpm - 120) < Math.abs(best.bpm - 120)) best = { bars, bpm };
  }
  return best;
}

/** Frames per bar at a tempo. */
export const barFramesAt = (bpm: number, sampleRate: number, beatsPerBar = 4): number => (sampleRate * 60 * beatsPerBar) / bpm;

/** The grid in force: the page's transport, or the free master loop's bars; null when there is none yet. */
export function gridOf(sync: SyncSpec, master: Master | null): Grid | null {
  if (sync.mode === 'transport') {
    return sync.barFrames && sync.barFrames > 0 ? { origin: sync.origin ?? 0, bar: sync.barFrames, beats: sync.beatsPerBar ?? 4 } : null;
  }
  return master ? { origin: master.anchor, bar: master.len / master.bars, beats: 4 } : null;
}

/** The unit a press snaps to (0: none). */
export function quantUnit(grid: Grid | null, q: Quant): number {
  if (!grid || q === 'off') return 0;
  return q === 'beat' ? grid.bar / grid.beats : grid.bar;
}

/** Soft clip for overdub: linear below 1, bounded below 2. */
export const softClip = (x: number): number => {
  const a = Math.abs(x);
  return a <= 1 ? x : Math.sign(x) * (1 + Math.tanh(a - 1));
};

/** Position in a loop: frames since the anchor, wrapped into the span. */
export const loopPos = (frame: number, anchor: number, span: number): number => (span > 0 ? (((frame - anchor) % span) + span) % span : 0);

/** Min/max columns over a loop (both channels), for its ring. */
export function loopPeaks(l: Float32Array, r: Float32Array, len: number, span: number, cols = PEAK_COLUMNS): { lo: Float32Array; hi: Float32Array } {
  const lo = new Float32Array(cols), hi = new Float32Array(cols);
  if (!(span > 0) || !(len > 0)) return { lo, hi };
  const per = span / cols, stride = Math.max(1, Math.floor(per / 64));
  for (let c = 0; c < cols; c++) {
    let mn = 0, mx = 0;
    const a = Math.floor(c * per), b = Math.max(a + 1, Math.floor((c + 1) * per));
    for (let p = a; p < b; p += stride) { const i = p < len ? p : p % len; const v = l[i]!, w = r[i]!; if (v < mn) mn = v; if (w < mn) mn = w; if (v > mx) mx = v; if (w > mx) mx = w; }
    lo[c] = mn; hi[c] = mx;
  }
  return { lo, hi };
}

/* ---------- tracks ---------- */

interface Layer { l: Float32Array | null; r: Float32Array | null; len: number; span: number; anchor: number; state: TrackState }

export interface TrackSnapshot {
  index: number;
  state: TrackState;
  /** Frames of content, and frames it plays over (half and double change the span). */
  len: number;
  span: number;
  anchor: number;
  reverse: boolean;
  level: number;
  mute: boolean;
  undo: number;
  redo: number;
  /** Pending: the frame a recording or a start or stop lands on (-1: none). */
  at: number;
  /** Recording: the frame it started on. */
  recStart: number;
  /** Bumped whenever the audio changes (the ring redraws). */
  version: number;
}

export class LoopTrack {
  l: Float32Array | null = null;
  r: Float32Array | null = null;
  len = 0;
  span = 0;
  anchor = 0;
  state: TrackState = 'empty';
  reverse = false;
  level = 1;
  mute = false;
  /** Smoothed play gain and level gain. */
  g = 0;
  gTarget = 0;
  mg = 1;
  /** Pending events (frames, -1 none). */
  recAt = -1;
  stopRecAt = -1;
  playAt = -1;
  stopAt = -1;
  recStart = -1;
  undo: Layer[] = [];
  redo: Layer[] = [];
  version = 0;
  /** This block, the track's own input is connected (a Playground cable): it records from that, not the main input. */
  own = false;
  /** The recording came from the main input (so the seam can borrow the history). */
  recFromMain = true;
  constructor(readonly index: number) {}

  layer(): Layer { return { l: this.l, r: this.r, len: this.len, span: this.span, anchor: this.anchor, state: this.state === 'overdub' ? 'playing' : this.state }; }
  restore(x: Layer): void {
    this.l = x.l; this.r = x.r; this.len = x.len; this.span = x.span; this.anchor = x.anchor;
    this.state = x.len > 0 ? (x.state === 'stopped' ? 'stopped' : 'playing') : 'empty';
    this.gTarget = this.state === 'playing' ? 1 : 0;
    this.version++;
  }
  pushUndo(): void { this.undo.push(this.layer()); if (this.undo.length > UNDO_DEPTH) this.undo.shift(); this.redo = []; }

  snapshot(): TrackSnapshot {
    const at = this.state === 'armed' ? this.recAt : this.state === 'recording' ? this.stopRecAt : this.playAt >= 0 ? this.playAt : this.stopAt;
    return { index: this.index, state: this.state, len: this.len, span: this.span, anchor: this.anchor, reverse: this.reverse, level: this.level, mute: this.mute, undo: this.undo.length, redo: this.redo.length, at, recStart: this.recStart, version: this.version };
  }
}

/* ---------- the engine ---------- */

export type LopolCommand =
  | { t: 'rec'; i: number }
  | { t: 'play'; i: number }
  | { t: 'stop'; i: number }
  | { t: 'clear'; i: number }
  | { t: 'undo'; i: number }
  | { t: 'redo'; i: number }
  | { t: 'half'; i: number }
  | { t: 'double'; i: number }
  | { t: 'reverse'; i: number; on?: boolean }
  | { t: 'mute'; i: number; on?: boolean }
  | { t: 'level'; i: number; v: number }
  | { t: 'retro'; i: number; bars?: number; seconds?: number }
  | { t: 'load'; i: number; l: Float32Array; r: Float32Array; endFrame?: number; bars?: number; reverse?: boolean }
  | { t: 'dump'; i: number; id?: number }
  | { t: 'playAll' }
  | { t: 'stopAll' }
  | { t: 'tracks'; n: number }
  | { t: 'sync'; sync: SyncSpec };

export type LopolReply =
  | { t: 'track'; track: TrackSnapshot }
  | { t: 'peaks'; i: number; lo: Float32Array; hi: Float32Array; version: number; /** Recording: columns filled so far. */ count?: number }
  | { t: 'master'; master: Master | null }
  | { t: 'dump'; i: number; id?: number; l: Float32Array; r: Float32Array; span: number; reverse: boolean; sampleRate: number }
  | { t: 'info'; i: number; text: string };

export class LopolEngine {
  tracks: LoopTrack[] = [];
  count: number;
  sync: SyncSpec = { mode: 'free', quant: 'bar' };
  master: Master | null = null;
  /** The absolute frame the next sample is. */
  frame = 0;
  private hl: Float32Array;
  private hr: Float32Array;
  private hpos = 0;
  private hfill = 0;
  private recL: Float32Array | null = null;
  private recR: Float32Array | null = null;
  private recTrack = -1;
  private recN = 0;
  private dirty = new Set<number>();

  constructor(readonly sampleRate: number, tracks = MIN_TRACKS, private emit: (m: LopolReply) => void = () => {}) {
    this.count = Math.min(MAX_TRACKS, Math.max(MIN_TRACKS, tracks));
    for (let i = 0; i < MAX_TRACKS; i++) this.tracks.push(new LoopTrack(i));
    const cap = Math.round(HISTORY_SECONDS * sampleRate);
    this.hl = new Float32Array(cap); this.hr = new Float32Array(cap);
  }

  grid(): Grid | null { return gridOf(this.sync, this.master); }
  unit(): number { return quantUnit(this.grid(), this.sync.quant); }
  private touch(i: number) { this.dirty.add(i); }

  /** The history sample at an absolute frame (0 when it has rolled out). */
  private hist(f: number, ch: 0 | 1): number {
    const back = this.frame - f;
    if (back <= 0 || back > this.hfill) return 0;
    const cap = this.hl.length;
    const j = (this.hpos - back + cap * 2) % cap;
    return ch === 0 ? this.hl[j]! : this.hr[j]!;
  }
  /** Frames of history held. */
  historyFrames(): number { return this.hfill; }

  handle(m: LopolCommand): void {
    if (m.t === 'sync') { this.sync = { ...m.sync }; return; }
    if (m.t === 'tracks') { this.count = Math.min(MAX_TRACKS, Math.max(MIN_TRACKS, Math.round(m.n))); for (let i = this.count; i < MAX_TRACKS; i++) this.clearTrack(i, false); this.checkMaster(); return; }
    if (m.t === 'playAll') { for (let i = 0; i < this.count; i++) if (this.tracks[i]!.state === 'stopped') this.play(i); return; }
    if (m.t === 'stopAll') { for (let i = 0; i < this.count; i++) { const s = this.tracks[i]!.state; if (s === 'playing' || s === 'overdub') this.stop(i); } return; }
    const i = m.i;
    if (!(i >= 0 && i < this.count)) return;
    const t = this.tracks[i]!;
    switch (m.t) {
      case 'rec': this.press(i); break;
      case 'play': this.play(i); break;
      case 'stop': this.stop(i); break;
      case 'clear': this.clearTrack(i, true); this.checkMaster(); break;
      case 'undo': this.undo(i); break;
      case 'redo': this.redo(i); break;
      case 'half': if (t.len > 0 && t.state !== 'recording') { t.pushUndo(); this.endDub(t); t.span = Math.max(Math.round(this.sampleRate * 0.05), Math.round(t.span / 2)); t.version++; this.touch(i); } break;
      case 'double': if (t.len > 0 && t.state !== 'recording' && t.span * 2 <= MAX_LOOP_SECONDS * this.sampleRate) { t.pushUndo(); this.endDub(t); t.span *= 2; t.version++; this.touch(i); } break;
      case 'reverse': t.reverse = m.on ?? !t.reverse; t.version++; this.touch(i); break;
      case 'mute': t.mute = m.on ?? !t.mute; this.touch(i); break;
      case 'level': t.level = Math.max(0, Math.min(2, m.v)); this.touch(i); break;
      case 'retro': this.retro(i, m.bars, m.seconds); break;
      case 'load': this.load(i, m.l, m.r, m.endFrame, m.bars, m.reverse); break;
      case 'dump': this.dump(i, m.id); break;
    }
  }

  /** The record button: arm or record on an empty track, finish a recording, overdub on and off. */
  press(i: number): void {
    const t = this.tracks[i]!;
    const now = this.frame;
    if (t.state === 'empty') {
      if (this.recTrack >= 0 && this.recTrack !== i) this.finishNow(this.recTrack);
      const u = this.unit();
      const g = this.grid();
      let at = now;
      if (u > 0 && g) {
        const prev = prevBoundary(now, g.origin, u);
        const grace = Math.min(GRACE_SECONDS * this.sampleRate, u / 8);
        at = now - prev <= grace && !t.own && now - prev <= this.hfill ? prev : nextBoundary(now, g.origin, u);
      }
      t.recAt = at; t.state = at > now ? 'armed' : 'recording';
      this.recTrack = i; this.recN = 0; t.recFromMain = !t.own; t.recStart = at;
      this.ensureRec();
      // back-dated start: copy what was played since the bar line from the history
      if (at < now) { for (let f = at; f < now; f++) { this.recL![this.recN] = this.hist(f, 0); this.recR![this.recN] = this.hist(f, 1); this.recN++; } }
      t.version++; this.touch(i);
      return;
    }
    if (t.state === 'armed') { t.state = 'empty'; t.recAt = -1; this.recTrack = -1; this.touch(i); return; }
    if (t.state === 'recording') {
      const g = this.grid();
      const u = this.sync.quant === 'off' ? 0 : g ? this.unit() : 0;
      const raw = now - t.recStart;
      const len = Math.min(roundLength(raw, u), Math.round(MAX_LOOP_SECONDS * this.sampleRate));
      t.stopRecAt = t.recStart + len;
      if (t.stopRecAt <= now) this.finish(i, len);
      this.touch(i);
      return;
    }
    if (t.state === 'playing') { this.startDub(t); this.touch(i); return; }
    if (t.state === 'overdub') { this.endDub(t); this.touch(i); return; }
    if (t.state === 'stopped') { this.play(i, true); this.startDub(t); this.touch(i); }
  }

  play(i: number, now = false): void {
    const t = this.tracks[i]!;
    if (t.len <= 0 || (t.state !== 'stopped' && !(t.state === 'playing' && t.stopAt >= 0))) return;
    t.stopAt = -1;
    const u = now ? 0 : this.unit(), g = this.grid();
    t.playAt = u > 0 && g ? nextBoundary(this.frame, g.origin, u) : this.frame;
    if (t.playAt <= this.frame) { t.state = 'playing'; t.gTarget = 1; t.playAt = -1; }
    this.touch(i);
  }

  stop(i: number): void {
    const t = this.tracks[i]!;
    if (t.state === 'armed' || t.state === 'recording') { this.press(i); return; }
    if (t.state === 'stopped' && t.playAt >= 0) { t.playAt = -1; this.touch(i); return; }
    if (t.state !== 'playing' && t.state !== 'overdub') return;
    this.endDub(t);
    const u = this.unit(), g = this.grid();
    t.stopAt = u > 0 && g ? nextBoundary(this.frame, g.origin, u) : this.frame;
    if (t.stopAt <= this.frame) { t.state = 'stopped'; t.gTarget = 0; t.stopAt = -1; }
    this.touch(i);
  }

  private startDub(t: LoopTrack): void {
    if (!t.l || !t.r || t.len <= 0) return;
    t.pushUndo();
    // overdub writes into fresh arrays the length of the span (half and double become real), so older layers keep theirs
    const n = t.span, l = new Float32Array(n), r = new Float32Array(n);
    for (let p = 0; p < n; p++) { const j = p < t.len ? p : p % t.len; l[p] = t.l[j]!; r[p] = t.r[j]!; }
    t.l = l; t.r = r; t.len = n; t.state = 'overdub'; t.version++;
  }
  private endDub(t: LoopTrack): void { if (t.state === 'overdub') { t.state = 'playing'; t.version++; this.touch(t.index); } }

  private ensureRec(): void {
    const cap = Math.round(MAX_LOOP_SECONDS * this.sampleRate);
    if (!this.recL || this.recL.length < cap) { this.recL = new Float32Array(cap); this.recR = new Float32Array(cap); }
  }

  /** Stop a recording right now, at whatever length it has (another track wants to record). */
  private finishNow(i: number): void {
    const t = this.tracks[i]!;
    if (t.state === 'armed') { t.state = 'empty'; t.recAt = -1; this.recTrack = -1; this.touch(i); return; }
    if (t.state === 'recording') this.finish(i, Math.max(1, this.recN));
  }

  private finish(i: number, len: number): void {
    const t = this.tracks[i]!;
    const n = Math.max(1, Math.min(len, this.recN));
    t.pushUndo();
    const l = this.recL!.slice(0, n), r = this.recR!.slice(0, n);
    this.seam(l, r, n, t.recStart, t.recFromMain);
    t.l = l; t.r = r; t.len = n; t.span = n; t.anchor = t.recStart;
    t.state = 'playing'; t.g = 1; t.gTarget = 1; t.recAt = -1; t.stopRecAt = -1;
    this.recTrack = -1; this.recN = 0;
    t.version++; this.touch(i);
    if (this.sync.mode === 'free' && !this.master) this.setMaster(n, t.anchor);
  }

  /** Make the wrap from the loop's end to its start seamless. */
  private seam(l: Float32Array, r: Float32Array, n: number, start: number, fromMain: boolean): void {
    const x = Math.min(Math.floor(n / 4), Math.round((fromMain ? SEAM_SECONDS : OWN_FADE_SECONDS) * this.sampleRate));
    if (x < 2) return;
    if (fromMain && start - x >= this.frame - this.hfill) {
      // the tail blends into the audio that came just before the start: the wrap then lands where the take began
      for (let j = 0; j < x; j++) {
        const w = (j + 1) / x, a = Math.cos(w * Math.PI / 2), b = Math.sin(w * Math.PI / 2), k = n - x + j;
        l[k] = l[k]! * a + this.hist(start - x + j, 0) * b;
        r[k] = r[k]! * a + this.hist(start - x + j, 1) * b;
      }
      return;
    }
    for (let j = 0; j < x; j++) { const w = j / x; l[j] = l[j]! * w; r[j] = r[j]! * w; l[n - 1 - j] = l[n - 1 - j]! * w; r[n - 1 - j] = r[n - 1 - j]! * w; }
  }

  private setMaster(len: number, anchor: number): void {
    const { bars, bpm } = tempoFromLength(len, this.sampleRate);
    this.master = { len, anchor, bars, bpm };
    this.emit({ t: 'master', master: this.master });
  }
  /** Free mode: the master goes when every track is empty. */
  private checkMaster(): void {
    if (this.master && this.tracks.slice(0, this.count).every((t) => t.state === 'empty')) { this.master = null; this.emit({ t: 'master', master: null }); }
  }

  private clearTrack(i: number, undoable: boolean): void {
    const t = this.tracks[i]!;
    if (this.recTrack === i) { this.recTrack = -1; this.recN = 0; }
    if (t.state === 'empty' && t.len === 0) { t.recAt = -1; return; }
    if (undoable && t.len > 0) t.pushUndo();
    t.l = null; t.r = null; t.len = 0; t.span = 0; t.state = 'empty'; t.g = 0; t.gTarget = 0;
    t.recAt = t.stopRecAt = t.playAt = t.stopAt = -1; t.recStart = -1;
    t.version++; this.touch(i);
  }

  private undo(i: number): void {
    const t = this.tracks[i]!;
    if (t.state === 'armed' || t.state === 'recording') { this.clearTrack(i, false); this.checkMaster(); return; }
    const x = t.undo.pop(); if (!x) return;
    t.redo.push(t.layer());
    t.restore(x); this.touch(i);
    if (this.sync.mode === 'free' && !this.master && t.len > 0) this.setMaster(t.len, t.anchor);
    this.checkMaster();
  }
  private redo(i: number): void {
    const t = this.tracks[i]!;
    if (t.state === 'armed' || t.state === 'recording') return;
    const x = t.redo.pop(); if (!x) return;
    t.undo.push(t.layer());
    t.restore(x); this.touch(i);
    if (this.sync.mode === 'free' && !this.master && t.len > 0) this.setMaster(t.len, t.anchor);
    this.checkMaster();
  }

  /** Loop what was just played: the last bars (or seconds) of the main input, ending on the bar line just gone. */
  private retro(i: number, bars = 2, seconds?: number): void {
    const t = this.tracks[i]!;
    if (t.state === 'armed' || t.state === 'recording') return;
    const g = this.grid();
    const frames = Math.round(g && !seconds ? bars * g.bar : (seconds ?? bars * 2) * this.sampleRate);
    const end = g ? prevBoundary(this.frame, g.origin, g.bar) : this.frame;
    if (frames < 16 || this.frame - (end - frames) > this.hfill) { this.emit({ t: 'info', i, text: `Not enough held yet: the look-back has ${(this.hfill / this.sampleRate).toFixed(1)} s` }); return; }
    const l = new Float32Array(frames), r = new Float32Array(frames);
    for (let k = 0; k < frames; k++) { l[k] = this.hist(end - frames + k, 0); r[k] = this.hist(end - frames + k, 1); }
    this.seam(l, r, frames, end - frames, true);
    t.pushUndo();
    t.l = l; t.r = r; t.len = frames; t.span = frames; t.anchor = end - frames;
    t.state = 'playing'; t.g = 0; t.gTarget = 1; t.playAt = t.stopAt = -1;
    t.version++; this.touch(i);
    if (this.sync.mode === 'free' && !this.master) this.setMaster(frames, t.anchor);
  }

  /** Put audio on a track (a tape, a capture-buffer snapshot). With `endFrame`, its last sample sounded at that frame:
   *  with a grid it is trimmed to `bars` ending on the bar line at or before it, so it plays in phase. */
  private load(i: number, l0: Float32Array, r0: Float32Array, endFrame?: number, bars?: number, reverse?: boolean): void {
    const t = this.tracks[i]!;
    if (t.state === 'armed' || t.state === 'recording' || !l0.length) return;
    const g = this.grid();
    let l = l0, r = r0.length === l0.length ? r0 : l0, anchor = g ? g.origin : this.frame;
    if (endFrame !== undefined) {
      const end = g ? prevBoundary(endFrame, g.origin, g.bar) : endFrame;
      const cut = Math.max(0, l.length - (endFrame - end));
      const want = g && bars ? Math.round(bars * g.bar) : cut;
      const from = Math.max(0, cut - want);
      l = l.slice(from, cut); r = r.slice(from, cut);
      anchor = end - l.length;
    }
    if (l.length < 16) return;
    t.pushUndo();
    t.l = l; t.r = r; t.len = l.length; t.span = l.length; t.anchor = anchor;
    if (reverse !== undefined) t.reverse = reverse;
    t.state = 'playing'; t.g = 0; t.gTarget = 1; t.playAt = t.stopAt = -1;
    t.version++; this.touch(i);
    if (this.sync.mode === 'free' && !this.master) this.setMaster(t.len, anchor);
  }

  private dump(i: number, id?: number): void {
    const t = this.tracks[i]!;
    const n = t.span, l = new Float32Array(n), r = new Float32Array(n);
    if (t.l && t.r && t.len > 0) for (let p = 0; p < n; p++) { const j = p < t.len ? p : p % t.len; l[p] = t.l[j]!; r[p] = t.r[j]!; }
    this.emit({ t: 'dump', i, id, l, r, span: n, reverse: t.reverse, sampleRate: this.sampleRate });
  }

  /** Gate edges from the Playground: rec (record / overdub / play) and play (play or stop). */
  gate(i: number, which: 'rec' | 'play'): void {
    if (which === 'rec') this.press(i);
    else { const s = this.tracks[i]!.state; if (s === 'playing' || s === 'overdub') this.stop(i); else this.play(i); }
  }

  /**
   * One block. `main` is the main input (L, R), `own[i]` a track's own input when connected; `out[i]` gets track i
   * (L, R). Every array is at least `n` long.
   */
  process(main: readonly [Float32Array, Float32Array] | null, own: readonly (readonly [Float32Array, Float32Array] | null)[], out: readonly (readonly [Float32Array, Float32Array] | null)[], n: number): void {
    const k = 1 - Math.exp(-1 / (RAMP_SECONDS * this.sampleRate));
    const cap = this.hl.length;
    for (let ti = 0; ti < MAX_TRACKS; ti++) { const o = out[ti]; if (o) { o[0].fill(0, 0, n); o[1].fill(0, 0, n); } this.tracks[ti]!.own = !!own[ti]; }
    for (let s = 0; s < n; s++) {
      const f = this.frame;
      const ml = main ? main[0][s]! : 0, mr = main ? main[1][s]! : 0;
      for (let ti = 0; ti < this.count; ti++) {
        const t = this.tracks[ti]!;
        const src = own[ti];
        const il = src ? src[0][s]! : ml, ir = src ? src[1][s]! : mr;
        // events landing on this frame
        if (t.state === 'armed' && f >= t.recAt) { t.state = 'recording'; this.touch(ti); }
        if (t.state === 'recording' && this.recTrack === ti && f >= t.recStart) {
          if (this.recN < this.recL!.length) { this.recL![this.recN] = il; this.recR![this.recN] = ir; this.recN++; }
          if ((t.stopRecAt >= 0 && f + 1 >= t.stopRecAt) || this.recN >= this.recL!.length) this.finish(ti, t.stopRecAt >= 0 ? t.stopRecAt - t.recStart : this.recN);
        }
        if (t.playAt >= 0 && f >= t.playAt) { t.state = 'playing'; t.gTarget = 1; t.playAt = -1; this.touch(ti); }
        if (t.stopAt >= 0 && f >= t.stopAt) { this.endDub(t); t.state = 'stopped'; t.gTarget = 0; t.stopAt = -1; this.touch(ti); }
        // play (and overdub) the loop
        t.g += (t.gTarget - t.g) * k;
        const mt = t.mute ? 0 : t.level;
        t.mg += (mt - t.mg) * k;
        if (t.len > 0 && t.l && t.r && (t.g > 1e-4 || t.state === 'overdub')) {
          const pos = loopPos(f, t.anchor, t.span);
          const rp = t.reverse ? t.span - 1 - pos : pos;
          const j = rp < t.len ? rp : rp % t.len;
          const o = out[ti];
          if (o) { const a = t.g * t.mg; o[0][s] = t.l[j]! * a; o[1][s] = t.r[j]! * a; }
          if (t.state === 'overdub') { t.l[j] = softClip(t.l[j]! + il); t.r[j] = softClip(t.r[j]! + ir); }
        }
      }
      this.hl[this.hpos] = ml; this.hr[this.hpos] = mr;
      this.hpos = (this.hpos + 1) % cap; if (this.hfill < cap) this.hfill++;
      this.frame = f + 1;
    }
  }

  /** Tracks changed since the last call (the worklet posts their snapshots, and peaks when their audio changed). */
  takeDirty(): number[] { const d = [...this.dirty]; this.dirty.clear(); return d; }
  /** Overdub and recording change audio every block without a state change: the worklet asks now and then. */
  live(): number[] { const out: number[] = []; for (let i = 0; i < this.count; i++) { const s = this.tracks[i]!.state; if (s === 'overdub' || s === 'recording') out.push(i); } return out; }
  /** A recording's peaks so far (for the ring while it records). */
  recPeaks(cols = PEAK_COLUMNS): { lo: Float32Array; hi: Float32Array; count: number } | null {
    if (this.recTrack < 0 || !this.recL || this.recN <= 0) return null;
    const per = Math.max(1, Math.round(this.sampleRate / 32)), count = Math.min(cols, Math.ceil(this.recN / per));
    const span = count * per;
    const p = loopPeaks(this.recL, this.recR!, this.recN, span, count);
    return { ...p, count };
  }
  peaks(i: number): { lo: Float32Array; hi: Float32Array } { const t = this.tracks[i]!; return t.l && t.r ? loopPeaks(t.l, t.r, t.len, t.span) : { lo: new Float32Array(PEAK_COLUMNS), hi: new Float32Array(PEAK_COLUMNS) }; }
}
