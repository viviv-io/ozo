// ozo fm's colour layers, all ozo's own engines in the page's one AudioContext:
//   - tumut (the drum machine): its AudioWorklet core hosted here directly (tumut's engine makes its own context,
//     so this file starts the same 'drum-core' worklet on ours and sends it the kit's voice values, as tumut does);
//   - pads: humuh (additive), wawaw (three-osc) and tabat (wavetable), each hosted with hostIn, made on first use;
//   - sasas (texture) for beds: tape, rain, wind, worn record.
// Each layer goes through its own gain (the composer's mix) into a bus the engine filters and limits.
import { defaults } from '../synths/engine/types';
import { KITS } from '../synths/drums/kits';
import { PARAMS as DRUM_PARAMS, VOICE_IDS, voiceValues } from '../synths/drums/params';
import type { PadEngine } from './genres';
import type { DrumHit, LeadPart } from './compose';
import { voiceFor, type LeadEngine } from './leadPick';
import { MACRO_IDS, levelVolume, macroValues, type StationTune } from './leadTune';
import { LEAD_ENGINE_STRIP, PAD_ENGINE_STRIP, type FmEngine } from './gate';
import { louder, MeterTap, type Level } from '../broadcast/meterTap';

const DRUM_URL = new URL('../synths/drums/processor.js', import.meta.url);

/** A tumut kit's values with the top tamed: hats and cymbals darker and quieter than the kit's own. */
export function kitValues(name: string): Record<string, number> {
  const kit = KITS.find((k) => k.name === name) ?? KITS[0]!;
  const values: Record<string, number> = { ...defaults(DRUM_PARAMS), ...kit.values };
  for (const v of ['chh', 'ohh', 'ride', 'crash'] as const) { values[`${v}.tone`] = Math.min(values[`${v}.tone`] ?? 0.5, 0.4); values[`${v}.level`] = (values[`${v}.level`] ?? 0.8) * 0.7; }
  values['mix.crush'] = 0;
  return values;
}

/** tumut's core on our context. */
export class Drums {
  private node: AudioWorkletNode | null = null;
  private kit = '';
  constructor(private ctx: AudioContext, private out: AudioNode) {}

  async ready(): Promise<void> {
    await this.ctx.audioWorklet.addModule(DRUM_URL.href);
    this.node = new AudioWorkletNode(this.ctx, 'drum-core', { numberOfInputs: 0, outputChannelCount: [2] });
    this.node.connect(this.out);
    this.setKit(KITS[0]!.name);
  }

  setKit(name: string): void {
    if (name === this.kit || !this.node) return;
    this.kit = name;
    const values = kitValues(name);
    VOICE_IDS.forEach((v, i) => this.node!.port.postMessage({ type: 'params', voice: i, p: voiceValues(values, v) }));
    this.node.port.postMessage({ type: 'mix', drive: values['mix.drive'], crush: values['mix.crush'] });
  }

  hit(h: DrumHit, at: number): void {
    this.node?.port.postMessage({ type: 'hit', frame: Math.round(at * this.ctx.sampleRate), voice: VOICE_IDS.indexOf(h.v), vel: h.vel });
  }

  clear(): void { this.node?.port.postMessage({ type: 'clear' }); }
}

interface PadSynth { hostIn(ctx: AudioContext, dest: AudioNode): void; start(): AudioContext; loadPreset(n: string): void; noteOn(n: number, v?: number, at?: number): void; noteOff(n: number, at?: number): void; allOff(): void; setVolume(v: number): void; readonly ready: Promise<void> }
const PAD_PRESET: Record<PadEngine, string> = { humuh: 'Glass Pad', wawaw: 'Slow Glass Pad', tabat: 'Thin Pulse Pad' };
const PAD_LOAD: Record<PadEngine, () => Promise<PadSynth>> = {
  humuh: async () => new (await import('../synths/additive/engine')).AdditiveSynth(),
  wawaw: async () => new (await import('../synths/three-osc/engine')).ThreeOscSynth(),
  tabat: async () => new (await import('../synths/wavetable/engine')).WavetableSynth(),
};

/** The pad engines, one sounding at a time, cross-faded when the blend changes engine. */
export class Pads {
  private synths = new Map<PadEngine, { s: PadSynth; g: GainNode; strip: GainNode }>();
  private loading = new Map<PadEngine, Promise<{ s: PadSynth; g: GainNode; strip: GainNode }>>();
  private held: { e: PadEngine; notes: number[] } | null = null;
  /** The mixer strips (the stream cockpit), by engine: a gain after each engine's crossfade; 0 is off. */
  private strips: Partial<Record<FmEngine, number>> = {};
  private taps = new Map<PadEngine, MeterTap>();
  constructor(private ctx: AudioContext, private out: AudioNode) {}

  /** The strips now: each loaded engine glides to its gain over about 50 ms. */
  setStrips(strips: Partial<Record<FmEngine, number>>): void {
    this.strips = { ...strips };
    for (const [e, v] of this.synths) v.strip.gain.setTargetAtTime(this.stripGain(e), this.ctx.currentTime, 0.015);
  }
  private stripGain(e: PadEngine): number { return Math.max(0, this.strips[PAD_ENGINE_STRIP[e]] ?? 1); }

  private get(e: PadEngine): Promise<{ s: PadSynth; g: GainNode; strip: GainNode }> {
    let p = this.loading.get(e);
    if (!p) {
      p = PAD_LOAD[e]().then(async (s) => {
        const strip = this.ctx.createGain(); strip.gain.value = this.stripGain(e); strip.connect(this.out);
        const g = this.ctx.createGain(); g.gain.value = 0; g.connect(strip);
        s.hostIn(this.ctx, g); s.loadPreset(PAD_PRESET[e]); s.setVolume(0.36); s.start(); await s.ready; // 0.36: under 0 dBFS into its own master; the pad bus makes it up
        if (!this.taps.has(e)) this.taps.set(e, new MeterTap(this.ctx, strip));
        const v = { s, g, strip }; this.synths.set(e, v); return v;
      });
      this.loading.set(e, p);
    }
    return p;
  }

  /** Wait until an engine is loaded (a kept moment's first chord must sound). */
  async ready(e: PadEngine): Promise<void> { await this.get(e); }

  /** Warm an engine up before it is needed (the next phrase's). */
  prepare(e: PadEngine): void { void this.get(e); }

  /** A bar's chord at `at` (empty: let go). Chords hold to the next call; the old notes release as the new start. */
  chord(e: PadEngine, notes: number[], at: number): void {
    const prev = this.held;
    if (prev) { const p = this.synths.get(prev.e); if (p) for (const n of prev.notes) p.s.noteOff(n, at); }
    this.held = null;
    if (!notes.length) return;
    const v = this.synths.get(e);
    if (!v) { this.prepare(e); return; }
    for (const [k, x] of this.synths) x.g.gain.setTargetAtTime(k === e ? 1 : 0, at, 0.6);
    for (const n of notes) v.s.noteOn(n, 0.55, at);
    this.held = { e, notes };
  }

  /** Cockpit strip meters for loaded pad engines. */
  meters(): Partial<Record<FmEngine, Level>> {
    const out: Partial<Record<FmEngine, Level>> = {};
    for (const [e, tap] of this.taps) out[PAD_ENGINE_STRIP[e]] = tap.read();
    return out;
  }

  stop(): void { for (const { s } of this.synths.values()) s.allOff(); this.held = null; }
}

/** sasas's bed, faded in and out by preset. */
export class Texture {
  private s: import('../synths/texture/engine').TextureEngine | null = null;
  private now: string | null = null;
  private g: GainNode;
  constructor(private ctx: AudioContext, out: AudioNode) { this.g = ctx.createGain(); this.g.gain.value = 0; this.g.connect(out); }

  async set(preset: string | null, at: number): Promise<void> {
    if (preset === this.now) return;
    this.now = preset;
    if (!preset) { this.g.gain.setTargetAtTime(0, at, 1.2); return; }
    if (!this.s) {
      const { TextureEngine } = await import('../synths/texture/engine');
      this.s = new TextureEngine();
      this.s.hostIn(this.ctx, this.g);
      this.s.setVolume(0.35);
    }
    this.s.loadPreset(preset);
    this.s.run(true);
    this.g.gain.setTargetAtTime(1, at, 1.5);
  }

  stop(): void { this.s?.run(false); this.now = null; this.g.gain.value = 0; }
}

const LEAD_LOAD: Record<LeadEngine, () => Promise<PadSynth>> = {
  fm: async () => new (await import('../synths/fm/engine')).FmSynth(),
  'three-osc': PAD_LOAD.wawaw,
  wavetable: PAD_LOAD.tabat,
  additive: PAD_LOAD.humuh,
};

/** The lead and arp voices (leadPick.ts): ziriz, wawaw, tabat or humuh, one instance per voice id, made on first use
 *  and hosted in our context like the pads. A phrase's notes are played row by row, on the lookahead clock. */
export class Leads {
  private synths = new Map<string, PadSynth>();
  private loading = new Map<string, Promise<PadSynth>>();
  private by = new WeakMap<LeadPart, Map<number, LeadPart['notes']>>();
  /** What the Instruments panel set: macros and the arps' level (null: as the presets are). */
  private macro: Pick<StationTune, 'tone' | 'env' | 'level'> = { tone: 0, env: 0, level: 0 };
  private arps = 1;
  private base = new Map<string, Record<string, number>>();
  /** The mixer strips (the stream cockpit): a gain per voice, set by its engine's strip; 0 is off. */
  private strips: Partial<Record<FmEngine, number>> = {};
  private stripNodes = new Map<string, GainNode>();
  private taps = new Map<string, MeterTap>();
  constructor(private ctx: AudioContext, private out: AudioNode) {}

  /** The strips now: each loaded voice glides to its engine's gain over about 50 ms. */
  setStrips(strips: Partial<Record<FmEngine, number>>): void {
    this.strips = { ...strips };
    for (const [id, g] of this.stripNodes) g.gain.setTargetAtTime(this.stripGain(id), this.ctx.currentTime, 0.015);
  }
  private stripGain(id: string): number { const v = voiceFor(id); return v ? Math.max(0, this.strips[LEAD_ENGINE_STRIP[v.engine]] ?? 1) : 1; }

  /** The macros and the arps' level now, on every loaded voice and on the ones that load later. */
  tune(t: Pick<StationTune, 'tone' | 'env' | 'level'> & { arps?: number }): void {
    this.macro = { tone: t.tone, env: t.env, level: t.level };
    this.arps = t.arps ?? 1;
    for (const [id, s] of this.synths) this.applyMacros(id, s);
  }
  private applyMacros(id: string, s: PadSynth): void {
    const v = voiceFor(id), base = this.base.get(id);
    if (!v || !base) return;
    for (const [p, x] of Object.entries(macroValues(v.engine, base, this.macro))) (s as unknown as { setParam(i: string, n: number): void }).setParam(p, x);
    s.setVolume(levelVolume(v.volume, this.macro.level));
  }

  private get(id: string): Promise<PadSynth> | null {
    const v = voiceFor(id);
    if (!v) return null;
    let p = this.loading.get(id);
    if (!p) {
      p = LEAD_LOAD[v.engine]().then(async (s) => {
        const strip = this.ctx.createGain(); strip.gain.value = this.stripGain(id); strip.connect(this.out); this.stripNodes.set(id, strip);
        if (!this.taps.has(id)) this.taps.set(id, new MeterTap(this.ctx, strip));
        s.hostIn(this.ctx, strip); s.loadPreset(v.preset); s.setVolume(v.volume); s.start(); await s.ready;
        const g = s as unknown as { getParam(i: string): number };
        this.base.set(id, Object.fromEntries(MACRO_IDS[v.engine].flatMap((p) => { try { return [[p, g.getParam(p)] as const]; } catch { return []; } })));
        this.synths.set(id, s); this.applyMacros(id, s); return s;
      });
      this.loading.set(id, p);
    }
    return p;
  }

  /** Warm a voice up before its phrase plays. */
  prepare(part: LeadPart | undefined): void { if (part) void this.get(part.voice); }

  /** Row `r` of a phrase starts at `t`, one row lasting `d` seconds. A voice still loading skips its notes. */
  row(part: LeadPart | undefined, r: number, t: number, d: number): void {
    if (!part) return;
    const s = this.synths.get(part.voice);
    if (!s) { void this.get(part.voice); return; }
    let m = this.by.get(part);
    if (!m) { m = new Map(); for (const n of part.notes) { const a = m.get(n.row); if (a) a.push(n); else m.set(n.row, [n]); } this.by.set(part, m); }
    for (const n of m.get(r) ?? []) { s.noteOn(n.note, Math.min(1, n.vel * (n.arp ? this.arps : 1)), t); s.noteOff(n.note, t + Math.max(0.04, d * n.len * 0.9)); }
  }

  /** Cockpit strip meters: louder voice per lead engine strip (ziriz / wawaw / tabat / humuh). */
  meters(): Partial<Record<FmEngine, Level>> {
    const out: Partial<Record<FmEngine, Level>> = {};
    for (const [id, tap] of this.taps) {
      const v = voiceFor(id); if (!v) continue;
      const e = LEAD_ENGINE_STRIP[v.engine];
      out[e] = louder(out[e], tap.read());
    }
    return out;
  }

  stop(): void { for (const s of this.synths.values()) s.allOff(); }
}
