// ozo fm's picture: the station's look, reused. Holo-arsenal's Stage plays ozo's own looks full screen, and the
// broadcast overlay renderer (src/pages/broadcast/overlay.ts, the six themes A to F and the four lockups, imported
// as is) draws on a 1080p canvas on top, from the music's state.
//
// It is a demo, not a broadcast: no viewer count (viewers off), no chat (no poll, no bursts, no chat steering), no
// channel. The renderer's ident word "LIVE" is drawn as "ON AIR · DEMO" by a thin wrapper on the canvas context that
// swaps that one string in fillText and measureText alike, so the ident's layout fits the longer words. The overlay
// code itself is untouched.
import { list, originOf, Stage } from 'holo-arsenal';
import { bugAlpha, drawOverlay, H, KEYGEN_CARD, NO_OWNER, TERM_SECONDS, W, type OverlayState } from '../../src/pages/broadcast/overlay';
import { LOCKS, OVERLAY_DEFAULTS, THEMES, type LockId, type OverlayLayout, type ThemeId } from '../broadcast/layout';
import { applyHide, type OverlayPiece } from '../broadcast/overlayPick';
import CARDS from '../broadcast/chat/cards.json';
import type { FmRadio } from './engine';
import { Strain } from './tier';
import { comfortFrameInterval, comfortState, subscribeComfort } from 'maia-ui';

export { LOCKS, THEMES, type LockId, type ThemeId };

/** ozo's own looks only (no third-party looks, so no credit line is needed). */
export const LOOKS = list().filter((d) => originOf(d)?.licence === 'original').map((d) => ({ id: d.id, name: d.name, family: d.family }));

export type CardId = 'connect' | 'granted' | 'online' | 'keygen';
export const CARD_IDS: readonly CardId[] = ['connect', 'granted', 'online', 'keygen'];
const PRESETS = CARDS.presets as Record<string, { lines: string[]; big: string }>;

/** The one word swapped: the overlay's ident says LIVE; the demo says what it is. */
export const DEMO_WORDS: Record<string, string> = { LIVE: 'ON AIR · DEMO' };

function demoContext(g: CanvasRenderingContext2D): CanvasRenderingContext2D {
  const swap = (s: unknown) => (typeof s === 'string' && s in DEMO_WORDS ? DEMO_WORDS[s] : s);
  return new Proxy(g, {
    get(t, k) {
      if (k === 'fillText' || k === 'strokeText') return (s: string, ...a: [number, number, number?]) => t[k](swap(s) as string, ...a);
      if (k === 'measureText') return (s: string) => t.measureText(swap(s) as string);
      const v = Reflect.get(t, k, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set(t, k, v) { return Reflect.set(t, k, v, t); },
  });
}

export interface StageView { theme: ThemeId; lockup: LockId; look: string; autoLooks: boolean }

export class FmStage {
  private stage: Stage | null = null;
  private g: CanvasRenderingContext2D;
  private raf = 0;
  private lastDraw = 0;
  private sinceChange = 0;
  private card: { id: CardId; at: number } | null = null;
  private lookAt = 0;
  private attached = false;
  private wave = new Float32Array(1024);
  private offComfort: () => void = () => {};
  private paused = false;
  private heldFrame = false;
  /** Lite tier (tier.ts): a smaller look and a 15 fps overlay; `still` holds the look on one frame. */
  private lite = false;
  private still = false;
  private lastFrame = 0;
  /** Sustained, not a hitch: most frames over ~45 ms for 5 seconds (at that rate about 110 frames, 40 slow). */
  private strain = new Strain(40, 5000);
  /** Called once when frames keep taking longer than ~45 ms: the page steps down to lite. */
  onStrain: (() => void) | null = null;
  view: StageView = { theme: 'D', lockup: 'L3', look: LOOKS[0]?.id ?? '', autoLooks: true };
  /** Stream mode (streamMode.ts): steady pacing for the encoder (no step-down, no comfort pause, the overlay at a
   *  fixed 30 fps) and the stream's own overlay pieces hidden. */
  private stream: boolean;
  private hide: OverlayPiece[];

  constructor(holo: HTMLCanvasElement, private overlay: HTMLCanvasElement, private radio: FmRadio, o: { lite?: boolean; stream?: boolean; hide?: OverlayPiece[] } = {}) {
    this.stream = !!o.stream; this.hide = o.hide ?? [];
    overlay.width = W; overlay.height = H;
    this.g = demoContext(overlay.getContext('2d')!);
    this.lite = !!o.lite;
    try {
      // Lite: a third of the resolution and well under half the pixels (older GPUs).
      this.stage = new Stage(holo, { scale: this.lite ? 0.33 : 0.5, pixelBudget: this.lite ? 500_000 : 1_400_000, look: { watermark: false }, manual: true });
      if (this.view.look) this.stage.show(this.view.look);
    } catch { /* no WebGL2: the overlay and the music still run */ }
    this.radio.onGenre = () => { this.sinceChange = performance.now(); };
    // Comfort menu (maia-ui): Reduce motion stills the look; Calm visuals and Performance mode also calm it fully.
    // Calm visuals and Performance mode pause the look (one frame drawn, then held); Reduce motion slows it right down.
    const comfort = () => { const s = comfortState(); this.stage?.setReduce(s.reduceMotion); this.paused = s.calm || s.performance; this.heldFrame = false; };
    if (!this.stream) { comfort(); this.offComfort = subscribeComfort(comfort); } // a stream's picture follows no viewer's comfort settings
    const loop = (now: number) => { this.raf = requestAnimationFrame(loop); this.frame(now); };
    this.raf = requestAnimationFrame(loop);
  }

  set(v: Partial<StageView>): void {
    const was = this.view.look;
    this.view = { ...this.view, ...v };
    if (v.look && v.look !== was) { this.stage?.morphTo(v.look, 2); this.lookAt = performance.now(); }
    if (v.theme || v.lockup) this.sinceChange = performance.now();
  }

  showCard(id: CardId): void { this.card = { id, at: performance.now() }; }

  private frame(now: number): void {
    // The look: driven from here (manual Stage) so the comfort pause really stops the GPU work.
    // Strain: frames past ~45 ms while visible (not the first after a hidden tab) step down once.
    const dt = now - this.lastFrame; this.lastFrame = now;
    if (!this.stream && !document.hidden && dt > 45 && dt < 1000 && this.strain.hit(now)) this.onStrain?.();
    const hold = this.paused || this.still;
    if (this.stage && !document.hidden && (!hold || !this.heldFrame)) { this.stage.frame(now); this.heldFrame = hold; }
    const an = this.radio.output;
    if (an && !this.attached && this.stage) { this.stage.bus.attach(an); this.attached = true; }
    // Auto looks: a new look every 40 seconds while playing.
    const cs = this.stream ? { reduceMotion: false, performance: false } : comfortState();
    if (this.view.autoLooks && !cs.reduceMotion && !cs.performance && this.radio.playing && LOOKS.length > 1 && now - this.lookAt > 40000) {
      const i = LOOKS.findIndex((l) => l.id === this.view.look);
      this.set({ look: LOOKS[(i + 1 + Math.floor(Math.random() * (LOOKS.length - 1))) % LOOKS.length]!.id });
    }
    // The overlay at up to 30 frames a second (it is text and panels; the look underneath runs at full rate).
    // Performance mode drops it to maia-ui's low meter rate.
    if (now - this.lastDraw < (this.stream ? 33 : Math.max(this.lite ? 66 : 33, comfortFrameInterval()))) return;
    this.lastDraw = now;
    const g = this.g, st = this.radio.state();
    g.clearRect(0, 0, W, H);
    if (an) an.getFloatTimeDomainData(this.wave);
    const age = this.card ? (now - this.card.at) / 1000 : null;
    if (age !== null && age > TERM_SECONDS) this.card = null;
    const c = this.card && age !== null ? this.card : null;
    const owner = { ...NO_OWNER, keygen: c?.id === 'keygen' ? age : null, term: c && c.id !== 'keygen' ? { lines: PRESETS[c.id]!.lines, big: PRESETS[c.id]!.big, age: age! } : null };
    const look = LOOKS.find((l) => l.id === this.view.look);
    const d = new Date();
    const state: OverlayState = {
      now: { title: `${st.genre} · ${st.key}`, kind: 'generate', progress: ((st.bar - 1) % 32) / 32 },
      look: look ? { name: look.name, original: true, credit: null } : null,
      poll: null, steering: null, upNext: st.travel ? 'auto travel across the genre map' : null, card: null,
      bug: bugAlpha((now - this.sinceChange) / 1000), clock: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      viewers: null, twitch: null, level: this.radio.stats().rms * 2, wave: this.wave, theme: this.view.theme, t: now / 1000, owner,
    };
    const layout: OverlayLayout = { ...OVERLAY_DEFAULTS, viewers: { on: false }, poll: { ...OVERLAY_DEFAULTS.poll, on: false }, steering: { ...OVERLAY_DEFAULTS.steering, on: false }, bursts: { on: false }, theme: this.view.theme, lockup: this.view.lockup };
    drawOverlay(g, state, applyHide(layout, this.hide));
  }

  /** Step down while running: the overlay at 15 fps and the look held still (a frame-time climb means the GPU is behind). */
  setLite(on: boolean): void { this.lite = on; this.still = on; this.heldFrame = false; }

  dispose(): void { cancelAnimationFrame(this.raf); this.offComfort(); this.stage?.dispose(); }
}

export { KEYGEN_CARD };
