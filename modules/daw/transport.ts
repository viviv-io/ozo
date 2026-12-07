// senes's transport: one clock and one lookahead scheduler (tikit's, modules/sequencer) for the whole song. Each track is
// a scheduler Source that plays, beat by beat, whatever its timeline of segments says: a session clip (looping from its
// launch), silence (stopped), or the arrangement. Launches land on the next quantise boundary as a new segment, so the
// grid's queued, playing and stopping states are all read from the same data the notes come from.
//
// Recording: while record is on, each session segment that starts is written into the arrangement at the song position
// where it started, and grows until the next one; when it ends it replaces whatever was under it on that track.
// Pure TypeScript: time and the timer are injected (tests run minutes of music with a manual timer).
import { InternalClock, Scheduler, type NoteEvent, type NoteTarget, type PullWindow, type Source, type Timer } from '../sequencer';
import { type ArrClip, type DawClip, type DawSong, arrangementNotes, clipAt, loopNotes, nextBoundary } from './song';

type Seg =
  | { from: number; kind: 'arr' }
  | { from: number; kind: 'stop' }
  | { from: number; kind: 'clip'; scene: number; clip: string; zero: number; rec?: string; recDone?: boolean };

export interface TrackView {
  /** The session clip playing now (scene index), or null (silent, or following the arrangement). */
  playing: { scene: number; progress: number } | null;
  /** What happens at the next boundary: a scene's clip starts, the track stops, or it goes back to the arrangement. */
  next: { scene: number } | 'stop' | 'arr' | null;
  /** The track plays the arrangement now. */
  followsArr: boolean;
}
export interface TransportView {
  running: boolean;
  /** Clock beat now (0 at the play press). */
  beat: number;
  /** Song position in the arrangement, beats (loop brace applied). */
  pos: number;
  tracks: TrackView[];
  recording: boolean;
}

/** What a page needs from a song's transport: DawTransport (the window that plays) and DawMirror (a second window
 *  that follows it over the link) both meet it. */
export interface DawModel {
  readonly song: DawSong;
  readonly running: boolean;
  readonly recording: boolean;
  readonly quant: number;
  readonly loopOn: boolean;
  readonly muted: readonly boolean[];
  readonly soloed: readonly boolean[];
  readonly armed: readonly boolean[];
  readonly volume: readonly number[];
  readonly selection: DawSelection;
  view(): TransportView;
  subscribe(fn: () => void): () => void;
  update(): void;
  play(pos?: number): void;
  stop(): void;
  seek(pos: number): void;
  setTempo(bpm: number): void;
  setRecording(on: boolean): void;
  launch(t: number, s: number): void;
  launchScene(s: number): void;
  stopTrack(t: number): void;
  stopAll(): void;
  backToArrangement(): void;
  setMute(t: number, on: boolean): void;
  setSolo(t: number, on: boolean): void;
  setArm(t: number, on: boolean): void;
  setVolume(t: number, v: number): void;
  setQuant(q: number): void;
  setLoopOn(on: boolean): void;
  setSelection(patch: Partial<DawSelection>): void;
  /** Arrangement and loop edits (the page changes song.arrangement / song.loop, then calls this). */
  edit(patch: DawEdit): void;
  /** Engine preset for a track (applied by the rig). */
  setPreset(t: number, preset: string): void;
}

/** A song edit: whole arrangement, loop or slots; clips by id (added or replaced). */
export interface DawEdit { arrangement?: DawSong['arrangement']; loop?: DawSong['loop']; clips?: Record<string, DawClip>; slots?: DawSong['slots'] }

/** What is selected: a session slot and an arrangement clip. Shared between windows. */
export interface DawSelection { cell: { t: number; s: number } | null; clip: string | null }

export interface DawHandover {
  song: DawSong; running: boolean; pos: number; quant: number; loopOn: boolean; recording: boolean;
  muted: boolean[]; soloed: boolean[]; armed: boolean[]; volume: number[]; selection: DawSelection;
  /** The session scene each track was playing, or null. */
  playing: (number | null)[];
}

export interface TransportOptions {
  song: DawSong;
  now: () => number;
  /** The note target for track t (an engine, wrapped). */
  target: (t: number) => NoteTarget;
  timer?: Timer;
}

const EPS = 1e-6;
const mod = (a: number, m: number) => ((a % m) + m) % m;

export class DawTransport implements DawModel {
  song: DawSong;
  readonly clock: InternalClock;
  readonly scheduler: Scheduler;
  /** Launch quantise in beats: 4 = a bar, 0 = at once. */
  quant = 4;
  /** The loop brace plays (Arrangement); the brace itself is song.loop. */
  loopOn = true;
  private now: () => number;
  private segs: Seg[][] = [];
  private beat0 = 0;
  private pos0 = 0;
  private recOn = false;
  private recNo = 0;
  private recFrom = Infinity;
  /** Track mute and solo: decided as notes are scheduled. */
  muted: boolean[] = [];
  soloed: boolean[] = [];
  /** Tracks that record (all by default). */
  armed: boolean[] = [];
  /** Track volume 0..1 (the rig applies it to the engines). */
  volume: number[] = [];
  selection: DawSelection = { cell: null, clip: null };
  private listeners = new Set<() => void>();

  constructor(o: TransportOptions) {
    this.song = o.song;
    this.now = o.now;
    this.clock = new InternalClock(o.song.bpm, o.now(), 0);
    const targets: Record<string, NoteTarget> = {};
    o.song.tracks.forEach((_, t) => { targets[`t${t}`] = o.target(t); });
    this.scheduler = new Scheduler({ now: o.now, clock: this.clock, target: { noteOn() {}, noteOff() {} }, targets, timer: o.timer });
    this.resetSegs();
    this.volume = o.song.tracks.map(() => 0.8);
    this.armed = o.song.tracks.map(() => true);
    o.song.tracks.forEach((_, t) => this.scheduler.add(this.source(t)));
  }

  /* ---- shared settings (each change tells the listeners, so a second window follows) ---- */

  setMute(t: number, on: boolean): void { this.muted[t] = on; this.emit(); }
  setSolo(t: number, on: boolean): void { this.soloed[t] = on; this.emit(); }
  setArm(t: number, on: boolean): void { this.armed[t] = on; this.emit(); }
  setVolume(t: number, v: number): void { this.volume[t] = Math.max(0, Math.min(1, v)); this.emit(); }
  setQuant(q: number): void { this.quant = Math.max(0, q); this.emit(); }
  setLoopOn(on: boolean): void { this.loopOn = on; this.emit(); }
  setSelection(patch: Partial<DawSelection>): void { this.selection = { ...this.selection, ...patch }; this.emit(); }
  edit(patch: DawEdit): void {
    if (patch.arrangement) this.song.arrangement = patch.arrangement;
    if (patch.loop !== undefined) this.song.loop = patch.loop;
    if (patch.clips) this.song.clips = { ...this.song.clips, ...patch.clips };
    if (patch.slots) this.song.slots = patch.slots;
    this.emit();
  }
  setPreset(t: number, preset: string): void { const tr = this.song.tracks[t]; if (tr) { tr.preset = preset; this.emit(); } }

  /** Everything a window needs to carry on with this song (the handover when the playing window closes). */
  handover(): DawHandover {
    const v = this.view();
    return {
      song: this.song, running: this.running, pos: v.pos, quant: this.quant, loopOn: this.loopOn, recording: this.recOn,
      muted: [...this.muted], soloed: [...this.soloed], armed: [...this.armed], volume: [...this.volume], selection: this.selection,
      playing: v.tracks.map((x) => (x.playing ? x.playing.scene : null)),
    };
  }
  /** Take over a song handed over by another window. Starts playing (session clips relaunched at once) if it was. */
  takeOver(h: DawHandover): void {
    this.stop();
    this.song = h.song;
    Object.assign(this, { quant: h.quant, loopOn: h.loopOn, muted: h.muted, soloed: h.soloed, armed: h.armed, volume: h.volume, selection: h.selection });
    this.pos0 = h.pos;
    this.recOn = false;
    if (h.running) {
      this.play(h.pos);
      const q = this.quant;
      this.quant = 0;
      h.playing.forEach((s, t) => { if (s !== null) this.launch(t, s); });
      this.quant = q;
    }
    this.emit();
  }

  get running(): boolean { return this.scheduler.running; }
  get recording(): boolean { return this.recOn; }
  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit() { for (const f of this.listeners) f(); }

  private resetSegs() { this.segs = this.song.tracks.map(() => [{ from: -Infinity, kind: 'arr' } as Seg]); }

  /** Clock beat now. */
  beatNow(): number { return this.running ? this.clock.beatAt(this.now()) : this.beat0; }

  /** Song position (arrangement beats) at clock beat b, the loop brace applied when it is on and ahead of the start. */
  songPos(b: number): number {
    const p = this.pos0 + (b - this.beat0);
    const l = this.wrapLoop();
    if (!l || p < l.end) return p;
    return l.start + mod(p - l.start, l.end - l.start);
  }
  private wrapLoop(): { start: number; end: number } | null {
    const l = this.song.loop;
    if (!this.loopOn || this.recOn || !l || l.end - l.start < 1 || this.pos0 >= l.end) return null;
    return l;
  }
  /** Clock range [x, y) as linear pieces of song position: pos = p0 + (c - c0) within each. */
  private pieces(x: number, y: number): { c0: number; c1: number; p0: number }[] {
    const out: { c0: number; c1: number; p0: number }[] = [];
    const l = this.wrapLoop();
    let c = x;
    while (c < y - EPS) {
      const p = this.songPos(c);
      const room = l ? l.end - p : Infinity;
      const c1 = Math.min(y, c + room);
      out.push({ c0: c, c1, p0: p });
      if (c1 <= c + EPS) break;
      c = c1;
    }
    return out;
  }

  /* ---- transport ---- */

  /** Play from song position `pos` (beats), 60 ms from now so the first notes are on time. */
  play(pos = this.pos0): void {
    if (this.running) return;
    const at = this.now() + 0.06;
    this.beat0 = 0; this.pos0 = pos;
    this.clock.setBeat(0, at, this.song.bpm);
    if (this.recOn) this.recFrom = 0;
    this.scheduler.start(0);
    this.emit();
  }

  /** Stop: every note off, recording closed, session clips stopped, the position kept. */
  stop(): void {
    if (!this.running) return;
    const b = this.beatNow();
    this.update(b);
    this.finishRecording(b);
    this.pos0 = this.songPos(b);
    this.beat0 = 0;
    this.scheduler.stop();
    this.scheduler.panic();
    this.resetSegs();
    this.emit();
  }

  /** Jump the song position (Arrangement ruler). While playing it restarts there on the next quantise boundary. */
  seek(pos: number): void {
    if (!this.running) { this.pos0 = Math.max(0, pos); this.emit(); return; }
    this.beat0 = this.launchBeat();
    this.pos0 = Math.max(0, pos);
    this.emit();
  }

  setTempo(bpm: number): void {
    this.song.bpm = bpm;
    if (this.running) this.clock.setTempo(bpm, this.scheduler.horizon); else this.clock.setTempo(bpm, this.now());
    this.emit();
  }

  setRecording(on: boolean): void {
    const b = this.beatNow();
    if (on === this.recOn) return;
    if (this.running && !on) { this.update(b); this.finishRecording(b); }
    if (this.running && on) { this.pos0 = this.songPos(b); this.beat0 = b; }
    this.recOn = on;
    this.recFrom = this.running ? b : 0;
    this.emit();
  }

  /** The beat the next launch lands on. */
  private launchBeat(): number {
    if (!this.running) return 0;
    const horizon = this.clock.beatAt(this.scheduler.horizon);
    return Math.max(nextBoundary(this.beatNow(), this.quant), this.quant > 0 ? 0 : horizon);
  }
  private push(t: number, seg: Seg): void {
    const list = this.segs[t]!;
    const keep = list.filter((s) => s.from < seg.from - EPS);
    keep.push(seg);
    this.segs[t] = keep;
  }

  /** Launch the clip in slot (t, s) on the next boundary; starts the transport when stopped. */
  launch(t: number, s: number): void {
    const clip = this.song.slots[t]?.[s];
    if (!clip) { this.stopTrack(t); return; }
    const start = !this.running;
    const at = this.launchBeat();
    this.push(t, { from: at, kind: 'clip', scene: s, clip, zero: at });
    if (start) this.play();
    this.emit();
  }
  launchScene(s: number): void {
    const start = !this.running;
    const at = this.launchBeat();
    this.song.tracks.forEach((_, t) => {
      const clip = this.song.slots[t]?.[s];
      this.push(t, clip ? { from: at, kind: 'clip', scene: s, clip, zero: at } : { from: at, kind: 'stop' });
    });
    if (start) this.play();
    this.emit();
  }
  stopTrack(t: number): void {
    if (!this.running) return;
    this.push(t, { from: this.launchBeat(), kind: 'stop' });
    this.emit();
  }
  stopAll(): void { this.song.tracks.forEach((_, t) => this.stopTrack(t)); }
  /** Every track plays the arrangement again from the next boundary. */
  backToArrangement(): void {
    if (!this.running) { this.resetSegs(); this.emit(); return; }
    const at = this.launchBeat();
    this.song.tracks.forEach((_, t) => this.push(t, { from: at, kind: 'arr' }));
    this.emit();
  }

  /* ---- what the views read ---- */

  private segAt(t: number, b: number): Seg {
    const list = this.segs[t]!;
    let cur = list[0]!;
    for (const s of list) if (s.from <= b + EPS) cur = s;
    return cur;
  }

  view(b = this.beatNow()): TransportView {
    const tracks = this.song.tracks.map((_, t): TrackView => {
      const cur = this.segAt(t, b);
      const fut = this.segs[t]!.find((s) => s.from > b + EPS);
      let playing: TrackView['playing'] = null;
      if (this.running && cur.kind === 'clip') {
        const len = this.song.clips[cur.clip]?.length ?? 1;
        playing = { scene: cur.scene, progress: mod(b - cur.zero, len) / len };
      }
      const next: TrackView['next'] = !fut ? null : fut.kind === 'clip' ? { scene: fut.scene } : fut.kind === 'stop' ? 'stop' : 'arr';
      return { playing, next, followsArr: cur.kind === 'arr' };
    });
    return { running: this.running, beat: b, pos: this.songPos(b), tracks, recording: this.recOn };
  }

  /** Call often (each frame): writes recording into the arrangement and drops segments long past. */
  update(b = this.beatNow()): void {
    if (!this.running) return;
    this.song.tracks.forEach((_, t) => {
      const list = this.segs[t]!;
      list.forEach((s, i) => {
        if (s.kind !== 'clip' || s.from > b + EPS) return;
        const end = Math.min(b, list[i + 1]?.from ?? Infinity);
        const ended = (list[i + 1]?.from ?? Infinity) <= b + EPS;
        if (this.recOn && this.armed[t] !== false && !s.rec && s.from >= this.recFrom - EPS) {
          const clip = this.song.clips[s.clip]!;
          const id = `rec${Date.now().toString(36)}${this.recNo++}`;
          this.song.arrangement.push({ id, track: t, start: this.songPos(s.from), length: 0, clip: s.clip, offset: mod(s.from - s.zero, clip.length) });
          s.rec = id;
        }
        if (s.rec && !s.recDone) {
          const a = this.song.arrangement.find((c) => c.id === s.rec);
          if (a) a.length = Math.max(0, this.songPos(s.from) + (end - s.from) - a.start);
          if (ended) { s.recDone = true; if (a) this.overwrite(a); }
        }
      });
      // forget what is over: keep the segment playing now and everything after it
      const cur = list.findLastIndex((s) => s.from <= b + EPS);
      if (cur > 0 && list.slice(0, cur).every((s) => s.kind !== 'clip' || !s.rec || s.recDone)) this.segs[t] = list.slice(cur);
    });
  }

  private finishRecording(b: number): void {
    this.song.tracks.forEach((_, t) => {
      for (const s of this.segs[t]!) {
        if (s.kind !== 'clip' || !s.rec || s.recDone) continue;
        const a = this.song.arrangement.find((c) => c.id === s.rec);
        s.recDone = true;
        if (!a) continue;
        a.length = Math.max(0, this.songPos(s.from) + (b - s.from) - a.start);
        if (a.length < 0.25) this.song.arrangement = this.song.arrangement.filter((c) => c !== a);
        else this.overwrite(a);
      }
    });
    this.emit();
  }

  /** A recorded clip replaces whatever lay under it on its track. */
  private overwrite(a: ArrClip): void {
    const s = a.start, e = a.start + a.length;
    const out: ArrClip[] = [];
    for (const c of this.song.arrangement) {
      if (c === a || c.track !== a.track) { out.push(c); continue; }
      const cs = c.start, ce = c.start + c.length;
      if (ce <= s + EPS || cs >= e - EPS) { out.push(c); continue; }
      if (cs < s) out.push({ ...c, length: s - cs });
      if (ce > e) out.push({ ...c, id: `${c.id}~`, start: e, length: ce - e, offset: c.offset + (e - cs) });
    }
    this.song.arrangement = out;
  }

  /* ---- the sources ---- */

  private audible(t: number): boolean {
    if (this.muted[t]) return false;
    return !this.soloed.some(Boolean) || !!this.soloed[t];
  }

  private source(t: number): Source {
    let cursor = 0;
    const id = `daw:t${t}`;
    const target = `t${t}`;
    return {
      id,
      reset: (beat) => { cursor = beat; },
      pull: (w: PullWindow): NoteEvent[] => {
        const a = Math.max(cursor, w.clock.beatAt(w.now)), b = w.clock.beatAt(w.until);
        if (b <= a) return [];
        cursor = b;
        if (!this.audible(t)) return [];
        const out: NoteEvent[] = [];
        const list = this.segs[t]!;
        list.forEach((s, i) => {
          const from = Math.max(a, s.from), to = Math.min(b, list[i + 1]?.from ?? Infinity);
          if (to <= from) return;
          if (s.kind === 'clip') {
            const clip = this.song.clips[s.clip];
            if (!clip) return;
            const segEnd = list[i + 1]?.from ?? Infinity;
            for (const n of loopNotes(clip, s.zero, from, to, s.from, segEnd)) {
              out.push({ note: n.note, velocity: n.vel, at: w.clock.timeAt(n.at), off: w.clock.timeAt(n.off), target });
            }
          } else if (s.kind === 'arr') {
            for (const p of this.pieces(from, to)) {
              const span = p.c1 - p.c0;
              for (const n of arrangementNotes(this.song, t, p.p0, p.p0 + span)) {
                const at = p.c0 + (n.at - p.p0);
                const off = Math.min(at + (n.off - n.at), p.c1 + (this.wrapLoop() ? 0 : Infinity));
                out.push({ note: n.note, velocity: n.vel, at: w.clock.timeAt(at), off: w.clock.timeAt(Math.max(at + 0.01, off)), target });
              }
            }
          }
        });
        return out;
      },
    };
  }
}

export { clipAt };
