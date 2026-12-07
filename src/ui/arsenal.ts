// Holo's library inside ozo: the holo-arsenal package (imported from its source, not copied) behind the shell's
// background, fed by ozo's own audio. Holds the background source (the iris engine, the player or one look), the
// favourites (one Prefs under the arsenal's own storage key, so gallery, player and background agree), and the
// runtime that puts a Stage and a Sequencer on the background canvas.

import { FeatureBus, Prefs, Sequencer, Stage, get, list, type Look, type SequencerOptions } from 'holo-arsenal';
import { bus } from '../../modules/audio';
import { LiveSignal, holoOverride, liveFrame } from './holoSignal';

// ---------- favourites and settings: the arsenal's key ----------
export const PREFS_KEY = 'holo-arsenal:prefs';
export const prefs = new Prefs(localStorage, PREFS_KEY);

// ---------- what runs behind ozo ----------
export type HoloSource = { kind: 'iris' } | { kind: 'player' } | { kind: 'look'; id: string };
const SOURCE_KEY = 'ozo.holo.source';
const IRIS: HoloSource = { kind: 'iris' };
const readSaved = (): HoloSource => {
  try {
    const s = JSON.parse(localStorage.getItem(SOURCE_KEY) ?? 'null') as HoloSource | null;
    if (s?.kind === 'player') return s;
    if (s?.kind === 'look' && get(s.id)) return s;
  } catch { /* a broken entry falls back */ }
  return IRIS;
};
let saved = readSaved();
let preview: HoloSource | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
export const subscribeSource = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** What is behind ozo right now (a preview while the Player tab is open, else the saved choice). */
export const holoSource = () => preview ?? saved;
export const savedSource = () => saved;
/** Keep this as the background. */
export function setHoloSource(s: HoloSource) { saved = s; preview = null; localStorage.setItem(SOURCE_KEY, JSON.stringify(s)); emit(); }
/** Show this behind ozo for now without saving it (null goes back to the saved choice). */
export function previewHoloSource(s: HoloSource | null) { preview = s; emit(); }
export const sourceLabel = (s: HoloSource) => (s.kind === 'iris' ? 'Holo engine' : s.kind === 'player' ? (prefs.get<Partial<SequencerOptions>>('sequencer', {}).favouritesOnly ? 'Player · favourites' : 'Player · everything') : `Look · ${get(s.id)?.name ?? s.id}`);

// ---------- ozo's audio into a feature bus ----------
/** Feeds a FeatureBus from ozo's audio: the bus's analyser when it has one (full spectrum and waveform), otherwise the
 *  level and bands a page hands in (Generate) or the bus reads. Call step() once a frame before bus.update(). */
export class OzoFeed {
  private attached: AnalyserNode | null = null;
  private live = new LiveSignal();
  constructor(readonly fb: FeatureBus) {}
  step() {
    const o = holoOverride();
    // Live, while linked and playing (and no page has its own sound): its level, a hit per beat, and its exact clock
    const lf = o ? null : liveFrame();
    if (lf) {
      if (this.attached) { this.fb.attach(null); this.attached = null; }
      const s = this.live.read(lf);
      this.fb.setClock(lf.tempo, lf.beat);
      this.fb.setSignal({ rms: s.level, sub: s.bass, low: s.low, mid: s.mid, high: s.high, centroid: s.brightness, playing: true });
      if (s.onset) this.fb.pulse(s.onset);
      return;
    }
    this.live.reset();
    // an older copy of the audio bus (kept across a hot update) may not have the getter yet: fall back to its levels
    const node = o ? null : ((bus as { analyserNode?: AnalyserNode | null }).analyserNode ?? null);
    if (node !== this.attached) { this.fb.attach(node); this.attached = node; }
    if (node) return;
    const s = o ? o() : bus.read();
    this.fb.setSignal({ rms: s.level, sub: s.bass, low: s.low, mid: s.mid, high: s.high, centroid: s.brightness, playing: s.playing });
    if (s.onset > 0.15) this.fb.pulse(s.onset);
  }
}

/** A credit line or source address as plain text, without its scheme (credits name a source; nothing is fetched). */
export const plainText = (s?: string) => (s ? s.replace(/[a-z]+:\/\//g, '') : '');

/** Free a canvas's GPU context now rather than whenever it is collected (browsers allow only a few). */
export const loseContext = (gl: WebGL2RenderingContext | null | undefined) => { try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* already gone */ } };

// ---------- the runtime behind ozo ----------
export type Mode = 'on' | 'calm' | 'off';
const VEIL: Record<Mode, number> = { on: 0.3, calm: 0.55, off: 0.55 };
/** Hover previews meld over one bar (the player's own meld length is for its slow changes). */
const PREVIEW_BARS = 1;
/** A meld retargets to a newer hover only while its incoming look is still this far in (amount under ~6%). */
const RETARGET = 0.15;

export class ArsenalBackground {
  readonly stage: Stage;
  readonly seq: Sequencer;
  private feed: OzoFeed;
  private raf = 0;
  private mode: Mode = 'on';
  private source: HoloSource = IRIS;
  private listeners = new Set<() => void>();

  constructor(readonly canvas: HTMLCanvasElement, reduce: boolean) {
    this.stage = new Stage(canvas, { manual: true, scale: 0.5, veil: VEIL.on, calm: prefs.get('calm', 1), reduce, look: prefs.get<Partial<Look>>('look', {}) });
    this.feed = new OzoFeed(this.stage.bus);
    this.seq = new Sequencer(this.stage, list, prefs, { ...prefs.get<Partial<SequencerOptions>>('sequencer', {}), seed: (Date.now() >>> 0) || 1 });
    this.seq.onChange = () => { prefs.set('last', this.seq.current); this.emit(); };
    this.stage.onChange = () => this.emit();
    this.raf = requestAnimationFrame(this.loop);
  }

  /** What to show: the playlist, or one look (melded in). */
  setSource(s: HoloSource) {
    const was = this.source; this.source = s;
    this.held = undefined; this.want = null; // a new choice ends any hover preview
    if (s.kind === 'player') {
      // carry on from what is showing (a look picked before), else the last look played, else the top of the playlist
      if (!this.seq.current) {
        const last = prefs.get<string | null>('last', null);
        if (last && get(last) && this.seq.playlist().includes(last)) this.seq.go(last, 'picked');
        else this.seq.start(this.stage.bus.features);
      }
      void was;
    } else if (s.kind === 'look') {
      const st = this.stage.state;
      if (st.a === s.id && !st.morph) { /* already showing */ } else if (st.a) this.stage.morphTo(s.id, 2, 'Dust'); else this.stage.show(s.id);
      this.seq.current = s.id;
    }
    this.emit();
  }
  get playing() { return this.source.kind === 'player'; }

  // ---------- hover preview (the Library) ----------
  // One wanted look at a time. A change melds from whatever is showing (a preview melds straight into the next, never
  // back through the original). A meld that has barely started is retargeted; one further along finishes first, so a
  // quick sweep across the grid never stacks melds or pops a half-shown look away.
  private held: string | null | undefined = undefined; // what showed before the preview (undefined: not previewing)
  private want: string | null = null;
  get previewing() { return this.held !== undefined; }
  /** Meld the background to this look for now; endPreview() melds back. */
  previewLook(id: string) {
    if (!get(id)) return;
    if (this.held === undefined) { const st = this.stage.state; this.held = st.morph?.to ?? st.a; }
    this.want = id;
  }
  /** Meld back to what was showing before the preview, then let the player carry on. */
  endPreview() { if (this.held !== undefined) this.want = this.held; }
  private steer() {
    if (this.held === undefined) return;
    const st = this.stage.state, target = st.morph?.to ?? st.a, want = this.want;
    const back = want === this.held;
    if (!want || want === target) {
      if (back && !st.morph) { this.held = undefined; this.want = null; } // home again: the playlist resumes
      return;
    }
    const mode = this.seq.opts.meldMode ?? 'Mix';
    if (!st.morph) this.stage.morphTo(want, PREVIEW_BARS, mode);
    else if (st.morph.progress < RETARGET) this.stage.morphTo(want, PREVIEW_BARS, mode); // B is barely visible: swap it
  }
  setMode(m: Mode) {
    this.mode = m;
    this.stage.setVeil(VEIL[m]);
    this.stage.setCalm(m === 'calm' ? 1 : prefs.get('calm', 1));
  }
  setReduce(on: boolean) { this.stage.setReduce(on); }
  pointer(x: number, y: number, down: boolean) { this.stage.bus.pointer(x, y, down); }
  pulse(strength: number) { this.stage.bus.pulse(strength); }
  /** Save the sequencer and look settings (same keys as the arsenal's player). */
  save() { const { seed: _s, ...rest } = this.seq.opts; void _s; prefs.set('sequencer', rest); prefs.set('look', this.stage.look); this.emit(); }

  subscribe(f: () => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  private emit() { this.listeners.forEach((f) => f()); }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (this.mode === 'off' || document.hidden) return;
    this.feed.step();
    this.steer();
    this.stage.frame(now);
    if (this.source.kind === 'player' && this.held === undefined) this.seq.tick(this.stage.bus.features, now);
  };

  dispose() {
    cancelAnimationFrame(this.raf); this.raf = 0;
    const gl = this.stage.gl;
    this.stage.dispose();
    loseContext(gl);
    this.listeners.clear();
  }
}

// one at a time, owned by HoloLayer; the Holo page reads it
let current: ArsenalBackground | null = null;
const runtimeSubs = new Set<() => void>();
export const arsenal = () => current;
export const setArsenal = (a: ArsenalBackground | null) => { current = a; runtimeSubs.forEach((f) => f()); };
export const subscribeArsenal = (f: () => void) => { runtimeSubs.add(f); return () => { runtimeSubs.delete(f); }; };
