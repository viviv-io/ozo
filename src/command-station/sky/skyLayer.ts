// starfield sky: the sky itself. Iris (the vendored engine: WebGL2 feedback warp, emotions that meld) drawn first,
// masked by the chosen shape, with the starfield (starGl.ts: gravity bodies, ripples, comets, quasars, events)
// screened over it. ≤ 30 fps, paused while the tab is hidden, one developed still frame under Reduce Motion, off in
// Performance mode, and a lower resolution on small screens.
import { ThinkingSource } from './iris/thinking';
import { VisualizerEngine } from './iris/visualizer/renderer';
import { PRESETS, type Preset as IrisPreset } from './iris/visualizer/presets';
import { parseHex } from './iris/color/color';
import { emotionById } from './iris/emotions';
import type { EmotionLook } from './iris/types';
import { GravitySim } from './classic/gravity';
import { MELD_PERIOD, meldBodies } from './meld';
import { StarSky } from './starGl';
import { eventFrame, isOver, type SkyEvent } from './events';
import { moodLook, moodSignal, skyMaskImage, type SkyLook, type SkyState } from './look';
import type { SkyMood } from './director';

const FPS = 30;
const base = PRESETS.find((p) => p.id === 'tidal-glass')!;
const toPreset = (id: string, l: EmotionLook): IrisPreset => ({ ...base, ...l, id: `sky-${id}`, name: id, blurb: '', palette: [parseHex(l.palette[0]), parseHex(l.palette[1]), parseHex(l.palette[2])] });
const small = () => Math.min(innerWidth, innerHeight) < 700;

export class SkyLayer {
  readonly el: HTMLDivElement;
  private irisCanvas: HTMLCanvasElement;
  private starCanvas: HTMLCanvasElement;
  private engine: VisualizerEngine | null = null;
  private source: ThinkingSource;
  private stars: StarSky | null = null;
  private sim = new GravitySim();
  private raf = 0;
  private last = 0;
  private clock = 0;
  private lastT = 0;
  private ripPhase = 0;
  private breath = 0;
  private kaim = 0;
  private event: SkyEvent | null = null;
  private mood: SkyMood = 'idle';
  private appliedKey = '';
  private still = false;
  private off = false;
  /** Set if WebGL2 is missing: the ground stays plain. */
  failed = false;

  constructor(host: HTMLElement, private look: SkyLook, private state: SkyState) {
    this.el = document.createElement('div');
    this.el.className = 'sky-layer';
    this.irisCanvas = document.createElement('canvas'); this.irisCanvas.className = 'sky-iris';
    this.starCanvas = document.createElement('canvas'); this.starCanvas.className = 'sky-stars';
    this.irisCanvas.setAttribute('aria-hidden', 'true'); this.starCanvas.setAttribute('aria-hidden', 'true');
    this.el.append(this.irisCanvas, this.starCanvas);
    host.append(this.el);
    this.source = new ThinkingSource(state.signal);
    try {
      this.engine = new VisualizerEngine(this.irisCanvas, { source: this.source, art: null, motion: 1, wave: 1, autoAdvance: false, reducedMotion: false, meld: false, maxFps: FPS, maxScale: small() ? 0.75 : 1.25, paused: look.iris === 0 });
      this.stars = new StarSky(this.starCanvas);
      this.stars.maxScale = small() ? 1 : 1.5;
    } catch (e) { this.failed = true; console.warn('starfield sky: no WebGL2', e); }
    this.applyShape();
    this.applyMood(0.05);
    document.addEventListener('visibilitychange', this.onVis);
    addEventListener('resize', this.onResize);
    this.start();
  }

  /** Comfort: still (Reduce Motion: one developed frame) and off (Performance: no sky at all). */
  setComfort(still: boolean, off: boolean) {
    if (still === this.still && off === this.off) return;
    this.still = still; this.off = off;
    this.el.hidden = off;
    this.source.reduced = still;
    this.engine?.updateSettings({ reducedMotion: still, paused: still || off || this.look.iris === 0 });
    if (still && !off) { this.engine?.settle(120); this.drawStars(performance.now(), true); }
    this.start();
  }
  setLook(look: SkyLook) {
    const old = this.look; this.look = look;
    this.applyShape();
    // Iris at 0 (starfield classic): stop drawing it rather than draw it invisibly.
    if ((old.iris === 0) !== (look.iris === 0)) this.engine?.updateSettings({ paused: this.still || this.off || look.iris === 0 });
    if (old.mood !== look.mood) this.applyMood(2);
    if (this.still) this.drawStars(performance.now(), true);
  }
  setState(state: SkyState, seconds = state.blendSeconds) {
    this.state = state; this.appliedKey = '';
    this.applyShape(); this.applyMood(seconds);
  }
  setMood(m: SkyMood) {
    if (m === this.mood) return;
    const was = this.mood; this.mood = m;
    this.applyMood(m === 'done' ? 0.8 : 3.5);
    if (m === 'done' && was !== 'done') this.source.kick(1);
  }
  setEvent(e: SkyEvent | null) {
    this.event = e;
    if (!e) this.engine?.releasePointer();
    if (this.still) this.drawStars(performance.now(), true);
  }
  dispose() {
    cancelAnimationFrame(this.raf); this.raf = 0;
    document.removeEventListener('visibilitychange', this.onVis);
    removeEventListener('resize', this.onResize);
    this.engine?.dispose(); this.stars?.dispose(); this.el.remove();
  }

  private applyShape() {
    const sh = this.state.shape, c = this.irisCanvas;
    const masked = sh.mask !== 'none';
    c.classList.toggle('masked', masked);
    const img = skyMaskImage(sh);
    Object.assign(c.style, masked ? {
      left: `${sh.centerX}%`, top: `${sh.centerY}%`, maskImage: img, webkitMaskImage: img,
      maskSize: `${sh.width}% ${sh.height}%`, webkitMaskSize: `${sh.width}% ${sh.height}%`,
    } : { left: '', top: '', maskImage: '', webkitMaskImage: '', maskSize: '', webkitMaskSize: '' });
    c.style.opacity = String(this.look.iris * (masked ? sh.opacity : 1));
  }
  /** The chosen state, nudged by the attention mood (auto), or a mood picked by hand in the Look panel. */
  private applyMood(seconds: number) {
    const manual = this.look.mood !== 'auto' ? emotionById(this.look.mood) : undefined;
    const key = `${this.state.name}|${manual?.id ?? this.mood}`;
    if (key === this.appliedKey) return;
    this.appliedKey = key;
    const look = manual ? manual.look : moodLook(this.state.look, this.mood);
    const signal = manual ? manual.signal : moodSignal(this.state.signal, this.mood);
    this.engine?.setPreset(toPreset(key, look), seconds);
    this.source.setProfile(signal, seconds);
    if (this.still) this.engine?.settle(60);
  }

  private onVis = () => { if (!document.hidden) { this.last = performance.now(); this.start(); } };
  private onResize = () => {
    this.engine?.updateSettings({ maxScale: small() ? 0.75 : 1.25 });
    if (this.stars) this.stars.maxScale = small() ? 1 : 1.5;
    if (this.still) requestAnimationFrame(() => { this.engine?.settle(30); this.drawStars(performance.now(), true); });
  };
  private start() {
    if (this.raf || this.failed || this.still || this.off || document.hidden) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }
  private loop = (now: number) => {
    this.raf = 0;
    if (this.still || this.off || document.hidden) return;
    this.raf = requestAnimationFrame(this.loop);
    if (now - this.last < 1000 / FPS - 2) return;
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    this.clock += dt * this.look.speed;
    this.drawStars(now, false);
  };

  private drawStars(_now: number, still: boolean) {
    if (!this.stars || this.off) return;
    const L = this.look;
    const t = still ? 12 : this.clock;
    let bodies: Float32Array;
    let meldK = 0;
    if (L.meld > 0 && L.overlay === 'gravity') { // the meld cycle replaces the sim (still: a moment as they close)
      const m = meldBodies(still ? MELD_PERIOD * 0.36 : t);
      bodies = m.bodies; meldK = L.meld * m.closeness;
    } else if (still) { // a fresh sim run to 12 s, so the still frame has bodies in orbit
      const sim = new GravitySim(); for (let k = 0; k <= 120; k++) bodies = sim.step(k / 10, L);
      bodies = sim.out;
    } else bodies = this.sim.step(t, L);
    let ev: [number, number, number, number] = [0, 0, 0, 0], ev2: [number, number, number, number] = [0, 0, 0, 0], ev3: [number, number, number, number] = [0, 0, 0, 0];
    const e = this.event, wall = Date.now();
    if (e && !isOver(e, wall)) {
      const f = eventFrame(e, wall, still);
      ev = f.ev; ev2 = f.ev2; ev3 = f.ev3;
      // While something waits, the warp drifts toward the event.
      if (!still && this.mood === 'waiting') this.engine?.setPointer(f.focus.x, f.focus.y);
    }
    // The ripple's phase: 0.28 a second of sky time as before; with spiral ripple it breathes with iris (its level
    // speeds the rings a little on each breath), still slow: at most ~0.5 rings a second.
    const dt = Math.max(0, Math.min(0.1, t - this.lastT)); this.lastT = t;
    if (!still) {
      const level = this.source.getFrame(performance.now()).level;
      this.breath += (level - this.breath) * Math.min(1, dt * 2);
      this.ripPhase += dt * 0.28 * (1 + L.spiral * (this.breath * 1.6 - 0.3));
    }
    // Kaleidoscope: lined up on the first body (so it is always in the mirror) and turning slowly.
    const kal = L.kaleido >= 6 ? Math.round(L.kaleido) : 0;
    // The aim eases at most 0.08 rad a second (and ignores a body sitting on the centre), so it never jumps.
    if (Math.hypot(bodies[4]!, bodies[5]!) > 0.02) {
      const want = -Math.atan2(bodies[5]!, bodies[4]!);
      const diff = Math.atan2(Math.sin(want - this.kaim), Math.cos(want - this.kaim));
      this.kaim += still ? diff : Math.max(-0.08 * dt, Math.min(0.08 * dt, diff));
    }
    const krot = kal ? this.kaim + (still ? 0 : t * 0.01) : 0;
    this.stars.draw({
      spiral: L.spiral, ripPhase: still ? 1.3 : this.ripPhase, meldK, kal, krot,
      t, amt: L.intensity, hue: L.hue, move: still ? 0 : 1, emit: L.emission, ripple: still ? L.ripple * (0.3 + 0.5 * L.spiral) : L.ripple,
      comets: still || L.overlay === 'none' ? 0 : L.comets, haze: L.haze, mode: L.overlay === 'gravity' ? 1 : 0, bodies, ev, ev2, ev3,
    });
    this.starCanvas.style.opacity = L.overlay === 'none' && !e ? '0' : '1';
  }
}
