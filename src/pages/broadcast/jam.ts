// Jam on air on the stream page: kekek's voice (wawaw presets) in the page AudioContext, on the same program bus as
// the rest of the mix (strip → capture insert → master → limiter → RTMP and Hear it here). Speakers also get an
// optional late tap (hear=stream) when program-bus monitor is off; hear=local keeps that tap muted so cockpit kekek
// is the interactive self-listen. Notes arrive from the cockpit via the stream manager (station-virtual/core/jam.ts).
import { cleanJam, type JamHear } from '../../../station-virtual/core/jam';
import { JamRx, type JamAction } from '../../../modules/kekek/airRx';
import { jamToSpeakers } from '../../../modules/kekek/jamMonitor';
import { MeterTap, type Level } from '../../../modules/broadcast/meterTap';
import { JAM_SOUNDS, type JamSound } from '../../../modules/kekek/jamSound';
import { keyPcs, parseKeyText } from '../../../modules/kekek/nowKey';
import { readHeld } from '../../../modules/kekek/chordRead';
import { engineGain, type StreamSound } from '../../../modules/broadcast/sound';
import type { Playable } from '../../../modules/instruments/types';
import { keysRange, SpotFader, type ControlSpotView } from './controlSpot';

/** The page's clock for jam times (ms), the same kind of clock the cockpit stamps notes with. */
export const jamNow = (): number => performance.timeOrigin + performance.now();

export interface JamMusic {
  /** The station's key name now ("B harmonic minor"), or null. */
  key: string | null;
  /** The bar grid in AudioContext seconds (FmRadio.grid()), or null. */
  grid: { t: number; n: number; row: number } | null;
}

/** Where the jam voice is wired: program-bus insert (EQ/FX → master) always; speakers tap optional. */
export interface JamSinks {
  /** Program-bus insert (kekek EQ input → FX → master → limiter → dest + monitor). */
  capture: AudioNode;
  /** Hear it here gain; jam taps here only when hear is stream and program-bus monitor is off. */
  speakers: AudioNode;
}

/** Gain on the speaker tap: 1 when the owner listens through the stream, 0 when they hear locally. */
export function speakerTapLevel(hear: JamHear): number {
  return jamToSpeakers(hear) ? 1 : 0;
}

export class StreamJam {
  readonly rx = new JamRx();
  private strip: GainNode;
  private gate: GainNode;
  private hearGain: GainNode;
  private tap: MeterTap;
  private synth: Playable | null = null;
  private loading: Promise<void> | null = null;
  private sound: JamSound = JAM_SOUNDS[0];
  private fader = new SpotFader();
  private range: { low: number; high: number } | null = null;
  private keyName: string | null = null;
  private reopen: ReturnType<typeof setTimeout> | null = null;
  private hear: JamHear = 'local';
  /** True while program-bus Hear it here is on — jam→speakers tap stays 0 (jam already rides limiter → speakers). */
  private programBus = false;

  constructor(private ctx: AudioContext, sinks: JamSinks, private warn: (msg: string) => void = () => {}) {
    this.strip = ctx.createGain(); this.strip.gain.value = 0.7;
    this.gate = ctx.createGain(); this.gate.gain.value = 1;
    this.hearGain = ctx.createGain(); this.hearGain.gain.value = speakerTapLevel('local');
    this.tap = new MeterTap(ctx, this.strip);
    // First-class strip: same path as Generate/murum — into the program bus (EQ/FX → master → limiter).
    // No private side-bus into MediaStreamDestination (that made Hear it here miss or double kekek).
    this.gate.connect(this.strip);
    this.strip.connect(sinks.capture);
    this.strip.connect(this.hearGain).connect(sinks.speakers);
  }

  /** The cockpit's mixer strip (sound.engines.kekek). */
  level(s: StreamSound): void { this.strip.gain.setTargetAtTime(engineGain(s, 'kekek'), this.ctx.currentTime, 0.015); }
  /** Cockpit strip meter for kekek. */
  meter(): Level { return this.tap.read(); }

  /** One batch from the cockpit (as the manager passed it on). */
  receive(raw: unknown, music: JamMusic): void {
    const w = cleanJam(raw); if (!w) return;
    const now = jamNow();
    this.setHear(w.opts.hear);
    if (w.armed && w.opts.sound && (JAM_SOUNDS as readonly string[]).includes(w.opts.sound) && w.opts.sound !== this.sound) {
      this.sound = w.opts.sound as JamSound;
      if (this.synth) { this.synth.allOff(); this.synth.loadPreset(this.sound); }
    }
    if (w.armed) void this.load();
    const k = music.key ? parseKeyText(music.key) : null;
    this.keyName = k ? music.key : null;
    const g = music.grid;
    const grid = g ? { t: now + (g.t - this.ctx.currentTime) * 1000, n: g.n, rowMs: g.row * 1000 } : null;
    this.play(this.rx.receive(w, now, { now, keyPcs: k ? keyPcs(k) : null, grid }), now);
  }

  /** Route jam into the late speaker tap only when hear is stream and program-bus monitor is off. */
  setHear(hear: JamHear): void {
    if (this.hear === hear) return;
    this.hear = hear;
    this.applySpeakerTap();
  }

  /** Program-bus Hear it here on: jam already rides limiter → speakers; mute the extra jam→speakers tap. */
  setProgramBusMonitor(on: boolean): void {
    if (this.programBus === on) return;
    this.programBus = on;
    this.applySpeakerTap();
  }

  private applySpeakerTap(): void {
    const level = this.programBus ? 0 : speakerTapLevel(this.hear);
    this.hearGain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.02);
  }

  /** Every frame: the dead-cockpit check. */
  tick(): void { const now = jamNow(); this.play(this.rx.tick(now), now); }

  /** Releases everything (the page is going). */
  panic(): void { const now = jamNow(); this.play(this.rx.panic(now), now); }

  private play(actions: JamAction[], now: number): void {
    const s = this.synth, c = this.ctx;
    const at = (ms: number) => c.currentTime + Math.max(0, ms - now) / 1000;
    for (const a of actions) {
      if (a.kind === 'all-off') this.cut();
      else if (!s) continue; // the voice is still loading: PolyEngine would hold the note, but a late note is worse than none
      else if (a.kind === 'on') s.noteOn(a.note, a.vel, at(a.at));
      else s.noteOff(a.note, at(a.at));
    }
  }

  /** Every note off within 100 ms: the gate closes in ~10 ms, the voices are cut 20 ms in, the gate opens after. */
  private cut(): void {
    const g = this.gate.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.01);
    if (this.reopen) clearTimeout(this.reopen);
    setTimeout(() => this.synth?.allOff(), 20);
    this.reopen = setTimeout(() => { this.reopen = null; const t2 = this.ctx.currentTime; g.cancelScheduledValues(t2); g.setValueAtTime(0, t2); g.linearRampToValueAtTime(1, t2 + 0.01); }, 60);
  }

  private load(): Promise<void> {
    if (this.synth) return Promise.resolve();
    return (this.loading ??= (async () => {
      try {
        const { ThreeOscSynth } = await import('../../../modules/synths/three-osc/engine');
        const synth = new ThreeOscSynth();
        synth.hostIn(this.ctx, this.gate);
        synth.start();
        synth.loadPreset(this.sound);
        await synth.ready;
        this.synth = synth;
      } catch (e) { this.warn(`jam voice did not start: ${(e as Error).message}`); }
      finally { this.loading = null; }
    })());
  }

  /** The keys overlay now (null when it is fully hidden). `allowed`: the stream doesn't hide the Control spotlight. */
  spot(now = jamNow()): ControlSpotView | null {
    const held = this.rx.held();
    const alpha = this.fader.step(this.rx.armed && this.rx.show, held.length, this.rx.lastNote, now);
    if (alpha <= 0) return null;
    this.range = keysRange(held, this.range);
    const k = this.keyName ? parseKeyText(this.keyName) : null;
    const scale = k ? keyPcs(k) : [];
    const read = readHeld(held, scale);
    return { alpha, content: { kind: 'keys', held, scale, tonic: k ? k.tonic : null, keyName: this.keyName, chord: read.label, fit: k ? read.fit : '', low: this.range.low, high: this.range.high } };
  }

  dispose(): void {
    this.panic();
    if (this.reopen) clearTimeout(this.reopen);
    try { this.synth?.allOff(); } catch { /* gone */ }
    try { this.tap.dispose(); } catch { /* gone */ }
    setTimeout(() => { try { this.strip.disconnect(); this.gate.disconnect(); this.hearGain.disconnect(); } catch { /* gone */ } }, 200);
  }
}
