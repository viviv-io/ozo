// ozo fm's audio: every layer in one AudioContext, into a level-safe, gentle-topped master. Nothing is loaded but
// the engines' own worklets; no samples, no fetch.
//
//   pipip worklet ─ chip bus (high shelf -9 dB at 4.5 kHz, low-pass 7.5 kHz) ─┐
//   wubuw X / Y (the filter meld) ─ bass bus (low-pass 5 kHz) ────────────────┤
//   tumut core ─ drum bus (high shelf -6 dB at 6 kHz, low-pass 11 kHz) ───────┼─ transition low-pass (modom) ─ master
//   humuh / wawaw / tabat pads ─ pad bus (low-pass 6 kHz) ────────────────────┤
//   sasas bed ─ texture bus (low-pass 7 kHz) ─────────────────────────────────┘
//   tumut breaks (colour.ts; loaded when first wanted) ─ breaks bus ──────────┤
//   sends from chip, pads, texture and breaks ─ atmosphere return (cloud smear + long reverb, 150 Hz-5.5 kHz) ─┤
//   master: balab (modules/master: low cut, tilt, glue, true-peak limiter at -1 dBTP, loudness follower, volume) ─ analyser ─ out
//
// The chip sequencer runs on the main thread ahead of time (as pipip's own player does) and posts each tick with its
// frame; every other layer is scheduled from the same rows, so nothing drifts.
import { Headroom, type HeadroomMode } from './headroom';
import { Sequencer } from '../synths/chip/sequencer';
import { CHIPS } from '../synths/chip/chips';
import { SAMPLES, tableFrom } from '../synths/chip/samples';
import { Sub37Synth } from '../synths/sub37/engine';
import { SignalReader } from '../generate/signal';
import type { HoloSignal } from '../holo/signal';
import { Composer, ROWS, songOf, type Phrase, type Sweep } from './compose';
import { FM_ENGINES, gatePhrase, PAD_ENGINE_STRIP, stripOn, voxBoostOf, type FmEngine, type Gate } from './gate';
import { louder, MeterTap, type Level } from '../broadcast/meterTap';
import { twinPart, voxLive, writeVox } from './vovov';
import { BinauralBed, binauralOf } from './binauralBed';
import { LEAD_BUS_GAIN } from './leadPick';
import { blendAt, lead, travel, type PadEngine } from './genres';
import { Strain } from './tier';
import { setActiveTune, type StationTune } from './leadTune';
import { meldBlend, meldCode, meldPuck, meldS, planMeld, type MeldPlan } from './genreMeld';
import { Drums, Leads, Pads, Texture } from './layers';
import { blendOfPoint, rebuild, momentName, withColour, type Moment, type PathPoint } from './moments';
import { VoxLayer, VOX_BUS } from './vovov';
import { CHARACTERS, autoMeld, meldAt, meldName, wubParams } from './meld';
import TRANSITIONS from './transitions.gen.json';
import { ATMOS_LABELS, type AtmosLevel, type Colour } from './colour';
import { createBalab, type Balab } from '../master/balab';
import { SpaceStage } from '../space/stage';
import { trackerPans } from '../space/pan';
import { AutoBinding } from './automationAudio'; // [automation] EDM effect automation (automation.ts)

const CHIP_URL = new URL('../synths/chip/processor.js', import.meta.url);
/** Every bus's level relative to the old master's (0.4, about -8 dB): headroom into balab, so the summed buses stay under 0 dBFS. */
const HEADROOM = 0.4;
/** How far a wubuw param must move before it is sent again. */
const EPS: Record<string, number> = { 'filter.slope': 0, 'filter.cutoff': 4, 'filter.env': 0.05, 'fenv.decay': 0.005 };

export interface FmState {
  playing: boolean; key: string; tempo: number; bar: number; section: string; chords: string; genre: string; blend: string;
  puck: { x: number; y: number }; travel: boolean; meld: number; meldAuto: boolean; meldName: string; layers: string;
  /** Atmosphere setting (none / some / lots) and whether this phrase is an atmospheric one (and which kind). */
  atmos: string; atmosNow: string | null;
  /** Explore is steering travel. */
  exploring: boolean;
  /** A genre meld under way (genreMeld.ts): from and to (ids) and how far along the sounding phrase is (0..1). */
  melding: { from: string; to: string; s: number } | null;
}

export interface FmStats {
  peak: number; peakRecent: number; rms: number; seconds: number; silentReads: number; reads: number; pumpMs: number; pumpShare: number;
  /** The scheduler's lookahead now (s), the times its timer came later than that, and the times the next note was already in the past. */
  ahead: number; lateTimers: number; behind: number;
}

interface Running { k: number; bars: number; shape: CurveShape; release: string; name: string; startBar: number }

export class FmRadio {
  private composer: Composer;
  private ctx: AudioContext | null = null;
  private chip: AudioWorkletNode | null = null;
  private acid: Sub37Synth[] = [];
  private meldGain: GainNode[] = [];
  private drums: Drums | null = null;
  private pads: Pads | null = null;
  private leads: Leads | null = null;
  /** Each layer's trim (the Instruments panel's mix), after its bus's own gain. */
  private trims: Partial<Record<'lead' | 'bass' | 'pad' | 'drums' | 'breaks', GainNode>> = {};
  private tune: StationTune | null = null;
  private lastTrim: GainNode | null = null;
  private lastStrip: GainNode | null = null;
  private texture: Texture | null = null;
  private tlp: BiquadFilterNode | null = null;
  /** Space per bus (modules/space): width, rooms and the experimental 4D moves; bass stays centred and still. */
  private spaces: SpaceStage[] = [];
  private master: Balab | null = null;
  /** Loudness the master steers to: -14 LUFS on the fm page, -16 in the embed (web demos). */
  private target = -14;
  private busGain: Record<'drums' | 'tex', GainNode | null> = { drums: null, tex: null };
  private sends: { node: GainNode; base: number }[] = [];
  private colourLayers: Promise<typeof import('./colourLayers')> | null = null;
  private breaks: import('./colourLayers').BreaksLayer | null = null;
  private atmosReturn: import('./colourLayers').AtmosReturn | null = null;
  private breaksBus: GainNode | null = null;
  private atmosBus: GainNode | null = null;
  private sendNodes: GainNode[] = [];
  /** How often atmospheric sections come (none / some / lots). */
  private atmosLevel: AtmosLevel = 1;
  /** Playing a moment kept before the colour pass existed: phrases are written as they were then. */
  private legacy = false;
  /** Where auto travel steers to (null: the free wander). */
  private targets: Record<SteerBy, { x: number; y: number } | null> = { explore: null, playlist: null };
  /** Phrases left in a fast glide (a playlist's first stop): the puck lands within two phrases. */
  private fastLeft = 0;
  /** Where travel steers now: Explore wins while it runs (a playing playlist waits), else the playlist's stop. */
  private get target2(): { x: number; y: number } | null { return this.targets.explore ?? this.targets.playlist; }
  private analyser: AnalyserNode | null = null;
  private vovov: VoxLayer | null = null;
  /** The second vovov (a counter-melody on its own preset). Loads only when a phrase has one. */
  private vovov2: VoxLayer | null = null;
  /** Hypno stations: the binaural sines. Silent until a phrase asks. */
  private binaural: BinauralBed | null = null;
  /** vovov's boost from the playlist stop (1: the genre matrix's own weight). Part of the composition (in the path). */
  private voxBoost = 1;
  private seq: Sequencer | null = null;
  private slots: [Phrase, Phrase];
  private timer: ReturnType<typeof setInterval> | null = null;
  private statTimer: ReturnType<typeof setInterval> | null = null;
  private nextTime = 0;
  private rowsPlayed = 0;
  /** The last row scheduled: its AudioContext time, its number since the start (16 to a bar) and its length (grid()). */
  private gridAt: { t: number; n: number; row: number } | null = null;
  private held: number | null = null;
  private sent: Record<string, number>[] = [{}, {}];
  private reader = new SignalReader();
  private volume = 0.8;
  private manualMeld: number | null = null;
  private meldNow = 0;
  private puck: { x: number; y: number };
  /** Lite tier (tier.ts): no vovov, no breaks layer, no atmosphere return. Set at start or by the strain watch. */
  private lite = false;
  /** Called once when audio keeps running late (the scheduler fell behind the clock): the page steps down to lite. */
  onStrain: (() => void) | null = null;
  private strain = new Strain();
  /** How far ahead the scheduler writes: adapts to a struggling page (headroom.ts); the manual mode is the listener's. */
  readonly headroom = new Headroom();
  private lastPump = 0;
  setHeadroomMode(m: HeadroomMode): void { this.headroom.setMode(m); }
  /** A genre meld being written: its plan and the phrase step it is on (genreMeld.ts). */
  private gmeld: { plan: MeldPlan; k: number } | null = null;
  private travelling = true;
  private lastGenre = '';
  private trans: Running | null = null;
  private now: (Shown & { at: number })[] = [];
  /** What is sounding (the listener's now, behind the scheduler's lookahead): its phrase and where it came from. */
  private shown: Shown;
  /** For kept moments: where the composer started, the puck behind each phrase it wrote, and each slot's phrase
   * (its index in the path) and the rows played when it began. */
  private origin: { x: number; y: number };
  /** [x, y] for phrases written without colour (moments kept before it), [x, y, atmosphere level] with it. */
  private path: PathPoint[] = [];
  private slotCall: [number, number] = [0, 1];
  private slotRows: [number, number] = [0, 0];
  /**
   * The Instruments panel's tune for the station playing (null: none): the lead voice and pool verdicts are read by the
   * composer from the next phrase written; the macros and the mix are applied now, glided over a tenth of a second.
   */
  setTune(t: StationTune | null): void {
    const prev = this.tune;
    this.tune = t;
    setActiveTune(t);
    this.applyTune();
    if (!this.seq) return;
    // A new lead or new verdicts rewrite the next phrase (the pick is the composer's); a mix change only re-gates the
    // two phrases already written (gate.ts), so an off layer stops at once and the composer stays where it was.
    // (no tune and a tune with no lead and no verdicts pick the same: a stream joining a station stays on its clock)
    const pick = (x: StationTune | null) => JSON.stringify(x && x.on ? [x.lead, Object.entries(x.voices).filter(([, v]) => v.verdict).map(([id, v]) => [id, v.verdict]).sort()] : [null, []]);
    if (pick(prev) !== pick(t)) this.rewriteNext();
    else this.seq.setSong(this.song());
  }
  /** Chords MIDI role → pad engine (null: genre/composer pick). Live reassign re-gates both written phrases. */
  private padForce: PadEngine | null = null;
  /** Force the pad engine from the mixer’s Chords role; re-gates without stopping the stream clock. */
  setPadEngine(e: PadEngine | null): void {
    if (this.padForce === e) return;
    this.padForce = e;
    if (e) this.pads?.prepare(e);
    if (this.seq) this.seq.setSong(this.song());
  }
  /** What the gate reads now: the tune's mix (a layer at 0 is off), the engine strips, and an optional pad force. */
  private gateNow(): Gate {
    return { mix: this.tune && this.tune.on ? this.tune.mix : null, engines: this.strips, padEngine: this.padForce };
  }
  /** A phrase as it sounds under the mix and the strips. */
  private gated(p: Phrase): Phrase { return gatePhrase(p, this.gateNow()); }
  /** pipip's song: the two slots, gated. */
  private song() { return songOf(this.gated(this.slots[0]), this.gated(this.slots[1])); }
  /** Warm the next phrase's engines, never those of a layer or strip that is off. */
  private prepareNext(raw: Phrase): void {
    const p = this.gated(raw), g = this.gateNow();
    if ((!g.mix || g.mix.pad > 0) && stripOn(g, PAD_ENGINE_STRIP[p.padEngine])) this.pads?.prepare(p.padEngine);
    this.leads?.prepare(p.lead);
  }

  /** The mixer strips (the stream cockpit): each engine's gain, 0 = off (missing: 1). */
  private strips: Partial<Record<FmEngine, number>> = {};
  /** Each strip's gain node where the engine has a bus of its own. */
  private stripNodes: Partial<Record<FmEngine, GainNode>> = {};
  /** Silent taps on stripNodes for the Streams cockpit meters. */
  private stripTaps: Partial<Record<FmEngine, MeterTap>> = {};
  /**
   * Set the engine strips: bus gains glide over about 50 ms (never a click); pads and leads by their engine; an off
   * strip's notes are gated out of both written phrases now (gate.ts), so it starts no voices.
   */
  setEngines(levels: Partial<Record<FmEngine, number>>): void {
    this.strips = { ...levels };
    this.applyStrips();
    if (this.seq) this.seq.setSong(this.song());
  }
  private applyStrips(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const at = ctx.currentTime;
    for (const e of FM_ENGINES) { const v = this.strips[e] ?? 1; this.stripNodes[e]?.gain.setTargetAtTime(Math.max(0, v), at, 0.015); }
    this.pads?.setStrips(this.strips);
    this.leads?.setStrips(this.strips);
  }
  private ensureStripTaps(): void {
    const ctx = this.ctx; if (!ctx) return;
    for (const e of FM_ENGINES) {
      const n = this.stripNodes[e];
      if (n && !this.stripTaps[e]) this.stripTaps[e] = new MeterTap(ctx, n);
    }
  }
  /** Live strip levels for the cockpit mixer (linear 0..1). Pads/leads override shared bus taps when loaded. */
  engineMeters(): Record<string, Level> {
    this.ensureStripTaps();
    const out: Record<string, Level> = {};
    for (const e of FM_ENGINES) {
      const t = this.stripTaps[e];
      if (t) out[e] = t.read();
    }
    for (const [e, lv] of Object.entries(this.pads?.meters() ?? {})) out[e] = louder(out[e], lv);
    for (const [e, lv] of Object.entries(this.leads?.meters() ?? {})) out[e] = louder(out[e], lv);
    return out;
  }

  /** vovov on the stream: how often a phrase gets a part (0.5 the engine's own chance, 0 never) and a forced style. */
  private vox: { amount: number; style: string | null } = { amount: 0.5, style: null };
  setVox(o: { amount: number; style: string | null }): void {
    const v = { amount: Math.max(0, Math.min(1, o.amount)), style: o.style || null };
    if (v.amount === this.vox.amount && v.style === this.vox.style) return;
    this.vox = v;
    // the phrase not yet sounding gets its part again (writeVox is seeded by the phrase, so the composer stays put)
    const i = this.seq ? 1 - this.seq.order : 1;
    this.slots[i] = this.withVox(this.slots[i]!);
    if (this.seq) { this.seq.setSong(this.song()); const v = this.gated(this.slots[i]!).vox ?? null; this.vovov?.prepare(v); this.vovov2?.prepare(v ? twinPart(v) : null); }
  }
  /** A phrase's vovov part under the stream's amount and style. */
  private withVox(p: Phrase): Phrase {
    if (this.vox.amount === 0.5 && !this.vox.style) return p;
    const vox = voxLive() ? writeVox(p, this.seed, { boost: this.voxBoost * voxBoostOf(this.vox.amount) }) : null;
    return { ...p, vox: vox && this.vox.style ? { ...vox, style: this.vox.style } : vox };
  }
  private applyTune(): void {
    const t = this.tune && this.tune.on ? this.tune : null, ctx = this.ctx;
    this.leads?.tune({ tone: t?.tone ?? 0, env: t?.env ?? 0, level: t?.level ?? 0, arps: t?.mix.arps ?? 1 });
    if (!ctx) return;
    const m = t?.mix, at = ctx.currentTime;
    const set = (g: GainNode | undefined, v: number) => g?.gain.setTargetAtTime(v, at, 0.05);
    set(this.trims.lead, m?.lead ?? 1); set(this.trims.bass, m?.bass ?? 1); set(this.trims.pad, m?.pad ?? 1);
    set(this.trims.drums, m?.drums ?? 1); set(this.trims.breaks, m?.drums ?? 1);
  }

  /** A station's reseed (stations.ts): applied at the next phrase written while playing, at once before the first play.
   *  Each reseed starts a new generation of the path (a kept moment rebuilds from the latest one). */
  private pendingSeed: { seed: number; at: { x: number; y: number }; skip: number } | null = null;
  private gen = 0;
  private slotGen: [number, number] = [0, 0];
  /** The slots were just filled (start or a loaded moment): the first phrase start writes nothing. */
  private fresh = true;
  private st: FmStats = { peak: 0, peakRecent: 0, rms: 0, seconds: 0, silentReads: 0, reads: 0, pumpMs: 0, pumpShare: 0, ahead: 0.2, lateTimers: 0, behind: 0 };
  private recent: number[] = [];
  private pumpTotal = 0;
  private pumpCalls = 0;
  private startedWall = 0;
  private starting: Promise<void> | null = null;
  private spec: Float64Array | null = null;
  private specReads = 0;
  /** Called when a phrase starts sounding with its blend changed (for the overlay's now-playing card). */
  onGenre: ((genre: string) => void) | null = null;

  constructor(public seed = Math.floor(Math.random() * 1e9)) {
    this.puck = travel(0, seed);
    this.origin = { ...this.puck };
    this.composer = new Composer(seed, this.puck);
    this.slots = [this.compose(), this.compose()];
    this.lastGenre = this.slots[0].genre;
    this.shown = { phrase: this.slots[0], slot: 0, row: 0, call: 0, next: 1, rows: 0 };
  }

  /** The composer's next phrase, with the puck behind it remembered (a kept moment replays these). */
  private compose(): Phrase {
    const g = this.gmeld;
    if (g) {
      // A genre meld writes the blend itself: exactly A and B, the puck on the line between them.
      const s = meldS(g.plan, ++g.k);
      this.puck = meldPuck(g.plan, s);
      this.composer.setBlend(meldBlend(g.plan, s));
      if (s >= 1) this.gmeld = null;
      this.legacy = false;
      this.path.push([this.puck.x, this.puck.y, this.atmosLevel, this.voxBoost, meldCode(g.plan, s)]);
      return this.withVox(withColour(this.composer.next(), this.seed, this.atmosLevel, this.voxBoost));
    }
    // After a meld (landed or stopped), the puck's own blend again.
    if (this.composer.blendNow.meld) this.composer.setBlend(blendAt(this.puck));
    if (this.legacy) { this.path.push([this.puck.x, this.puck.y]); return this.composer.next(); }
    this.path.push(this.voxBoost === 1 ? [this.puck.x, this.puck.y, this.atmosLevel] : [this.puck.x, this.puck.y, this.atmosLevel, this.voxBoost]);
    return this.withVox(withColour(this.composer.next(), this.seed, this.atmosLevel, this.voxBoost));
  }

  /**
   * Meld from one genre to any other (ids), directly: the planned blend of the two (genreMeld.ts), heard from the next
   * phrase. `from` defaults to the genre leading now; another `from` starts there. Stops travel, Explore and a
   * playlist's steering; moving the puck stops the meld. Returns the plan, or null for an unknown or same pair.
   */
  meldTo(to: string, from?: string, opts: { scale?: number } = {}): MeldPlan | null {
    const now = lead(this.composer.blendNow).id;
    // From what plays now, at the tempo playing (the meld glides from there); another start is played at its own.
    const plan = planMeld(from ?? now, to, (from ?? now) === now ? this.composer.tempoNow : undefined);
    if (!plan) return null;
    // a host may stretch or shorten the meld (the station's Morph): 2 to 32 phrases, the plan's own at 1
    if (opts.scale && opts.scale !== 1) plan.phrases = Math.max(2, Math.min(32, Math.round(plan.phrases * opts.scale)));
    this.travelling = false;
    this.targets = { explore: null, playlist: null };
    this.fastLeft = 0;
    this.gmeld = { plan, k: plan.from.id === now ? 0 : -1 };
    this.rewriteNext();
    return plan;
  }
  /** Stop a genre meld where it is (the puck stays on the line; its own blend from the next phrase). */
  stopMeld(): void { if (!this.gmeld) return; this.gmeld = null; this.rewriteNext(); }
  /** The meld being written (null: none). */
  get meldPlan(): MeldPlan | null { return this.gmeld?.plan ?? null; }

  /** A host page's context and output (the embeddable player): play into them, and never suspend their context. */
  private host: { ctx: AudioContext; out: AudioNode } | null = null;
  /** A host's density lean, times each genre's own (1 = its own; 0.5 sparser, 1.5 busier). From the next phrase. */
  setDensity(bias: number): void { this.composer.densityBias = Math.max(0.2, Math.min(2, bias)); }
  /** The genre leading now (its id). */
  get leadId(): string { return lead(this.composer.blendNow).id; }
  attach(ctx: AudioContext, out: AudioNode): void {
    if (this.ctx) throw new Error('attach before the first play');
    this.host = { ctx, out };
  }

  get playing(): boolean { return this.timer !== null; }
  get context(): AudioContext | null { return this.ctx; }
  get output(): AnalyserNode | null { return this.analyser; }

  /**
   * Start (from a click, or straight after the PIN gate: its AudioContext, `globalThis.__gateAudio`, was made and
   * resumed in the gate's own key press, so the page may sound at once).
   */
  async play(): Promise<void> {
    if (this.playing) return;
    this.starting ??= this.setup();
    await this.starting;
    const ctx = this.ctx!;
    if (ctx.state !== 'running') await ctx.resume();
    const t = ctx.currentTime;
    this.master!.setVolume(this.volume);
    this.master!.fadeIn(0.4);
    this.nextTime = t + 0.06;
    this.startedWall = performance.now();
    this.lastPump = 0;
    this.pump();
    this.timer = setInterval(() => this.pump(), 25);
    this.statTimer ??= setInterval(() => this.measure(), 50);
  }

  /** Whether a context handed over by the gate is already running (so play() needs no gesture). */
  static gateReady(): boolean {
    const g = (globalThis as { __gateAudio?: AudioContext }).__gateAudio;
    return !!g && g.state === 'running';
  }

  /** Stop and let go for good (a host page's slot ended): the stats timer too. */
  dispose(): void { this.stop(); if (this.statTimer) { clearInterval(this.statTimer); this.statTimer = null; } }

  stop(): void {
    if (!this.timer || !this.ctx) return;
    clearInterval(this.timer);
    this.timer = null;
    const ctx = this.ctx;
    this.master!.fadeOut(0.25);
    for (const a of this.acid) a.allOff();
    this.pads?.stop();
    this.leads?.stop();
    this.breaks?.stop();
    this.vovov?.stop();
    this.vovov2?.stop();
    this.binaural?.stop(ctx.currentTime);
    this.held = null;
    this.now = [];
    setTimeout(() => { if (!this.timer) { this.chip?.port.postMessage({ type: 'flush' }); this.drums?.clear(); this.texture?.stop(); if (!this.host) void ctx.suspend(); } }, 400);
  }

  private async setup(): Promise<void> {
    const gate = (globalThis as { __gateAudio?: AudioContext }).__gateAudio;
    const ctx = (this.ctx = this.host?.ctx ?? gate ?? new AudioContext({ latencyHint: 'playback' }));
    const filt = (type: BiquadFilterType, f: number, q = 0.707, gain = 0) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = gain; return b; };
    const chain = (...n: AudioNode[]) => { for (let i = 0; i + 1 < n.length; i++) n[i]!.connect(n[i + 1]!); return n[0]!; };

    // Master.
    const tlp = (this.tlp = filt('lowpass', 18000, 0.6));
    // balab (modules/master): low cut, tilt, glue, a true-peak limiter at -1 dBTP and a loudness follower to the
    // target; the volume sits after the limiter. Every bus runs at HEADROOM (0.4, about -8 dB) of its old level, so the sum
    // reaches balab near -20 LUFS with peaks under 0 dBFS; the follower makes up the rest.
    const m = (this.master = await createBalab(ctx, { target: this.target, trim: 0, volume: this.volume }));
    m.fadeOut(0);
    const an = (this.analyser = ctx.createAnalyser()); an.fftSize = 4096; an.smoothingTimeConstant = 0.6;
    chain(tlp, m.input); m.output.connect(an); an.connect(this.host?.out ?? ctx.destination);

    // Buses, each with its own gentle top, then its Space stage (the engine's profile, so pipip gets half LRRL and
    // wubuw keeps 4D off: the bass stays centred and still).
    const tempo = this.slots[0].tempo;
    const bus = (gain: number, space: string, ...f: AudioNode[]) => {
      const g = ctx.createGain(); g.gain.value = gain * HEADROOM;
      const st = new SpaceStage(ctx, { engineId: space, bpm: tempo });
      this.spaces.push(st);
      const trim = (this.lastTrim = ctx.createGain());
      const strip = (this.lastStrip = ctx.createGain());
      chain(g, strip, trim, ...f, st.input); st.output.connect(tlp);
      return g;
    };
    const chipBus = bus(0.62, 'pipip', filt('highshelf', 4500, 0.707, -9), filt('lowpass', 7500, 0.5));
    this.stripNodes.pipip = this.lastStrip!;
    const bassBus = bus(1.24, 'sub37', filt('lowpass', 5000, 0.6)); this.trims.bass = this.lastTrim!; this.stripNodes.wubuw = this.lastStrip!;
    const drumBus = (this.busGain.drums = bus(0.7, 'drums', filt('highshelf', 6000, 0.707, -6), filt('lowpass', 11000, 0.5))); this.trims.drums = this.lastTrim!; this.stripNodes.tumut = this.lastStrip!;
    const padBus = bus(0.62, 'additive', filt('lowpass', 6000, 0.5)); this.trims.pad = this.lastTrim!; const padStrip = this.lastStrip!;
    // The lead bus (leadPick.ts): the same gentle top as the chip bus, so a swapped-in lead never gets brighter than pipip;
    // LEAD_BUS_GAIN sits about 2 dB under the chip bus (8 Dec 2026: the lead and arps overpowered the music).
    const leadBus = bus(LEAD_BUS_GAIN, 'additive', filt('highshelf', 4500, 0.707, -6), filt('lowpass', 7500, 0.5)); this.trims.lead = this.lastTrim!;
    const texBus = (this.busGain.tex = bus(0.5, 'texture', filt('lowpass', 7000, 0.5))); this.stripNodes.sasas = this.lastStrip!;
    // The colour pass's buses: breaks (into the drum Space profile) and the atmosphere return (no Space: already
    // diffuse), both made now but their engines load only when a phrase first wants them.
    this.breaksBus = bus(0.85, 'drums'); this.trims.breaks = this.lastTrim!; this.stripNodes.breaks = this.lastStrip!;
    this.atmosBus = ctx.createGain();
    this.stripNodes.atmosphere = ctx.createGain();
    const send = (from: AudioNode, base: number) => { const g = ctx.createGain(); g.gain.value = 0; from.connect(g).connect(this.atmosBus!); this.sends.push({ node: g, base }); return g; };
    // the sends leave after each strip, so an engine turned down is turned down in the return too
    this.sendNodes = [send(this.stripNodes.pipip!, 0.5), send(padStrip, 1), send(this.stripNodes.sasas!, 0.8), send(this.stripNodes.breaks!, 0.35)];
    // vovov (loads nothing until a phrase has a part).
    const voxBus = bus(VOX_BUS.gain, 'vox', filt('highshelf', VOX_BUS.deessHz, 0.707, VOX_BUS.deessDb), filt('lowpass', VOX_BUS.lowpassHz, 0.5));
    this.stripNodes.vovov = this.lastStrip!;
    this.vovov = new VoxLayer(ctx, this.auto.strip(ctx, 'vox', voxBus, tlp)); // [automation] strip
    this.vovov2 = new VoxLayer(ctx, voxBus);
    this.binaural = new BinauralBed(ctx, tlp);
    this.sendNodes.push(send(this.stripNodes.vovov!, 0.6));

    // pipip: the chip core in its worklet, NES-like (two pulses, triangle, noise), set up as pipip's own player does.
    await ctx.audioWorklet.addModule(CHIP_URL.href);
    const chip = CHIPS.nes;
    const node = (this.chip = new AudioWorkletNode(ctx, 'chip-core', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { channels: chip.channels.length } }));
    node.port.postMessage({ type: 'samples', samples: SAMPLES.map((s) => ({ kind: s.kind, data: s.data, rate: s.rate })) });
    const song = this.song();
    song.instruments.forEach((i, id) => { if (i.table) node.port.postMessage({ type: 'table', id, table: tableFrom(i.table) }); });
    node.port.postMessage({ type: 'output', pans: trackerPans(2, chip.channels.length), bits: chip.bits, rate: chip.rate });
    node.connect(this.auto.strip(ctx, 'chip', chipBus, tlp)); // [automation] strip
    this.seq = new Sequencer(song);

    // wubuw twice: the meld's two voices (see meld.ts), on Rubber Acid with their filters set by the meld.
    for (let v = 0; v < 2; v++) {
      const g = ctx.createGain(); g.gain.value = v === 0 ? 1 : 0; g.connect(this.auto.strip(ctx, 'bass', bassBus, tlp)); // [automation] strip
      const s = new Sub37Synth();
      s.hostIn(ctx, g);
      s.loadPreset('Rubber Acid');
      s.setParam('aenv.vel', 0.35);
      s.setParam('filter.slope', CHARACTERS[v]!.slope);
      // 0.4 (was 0.55): wubuw's own master compressor stays under 0 dBFS (it saw +1.5 dBFS); the bus makes it up.
      s.setVolume(0.4);
      s.start();
      this.acid.push(s);
      this.meldGain.push(g);
    }
    // [automation] each layer through its automation strip
    this.drums = new Drums(ctx, this.auto.strip(ctx, 'drums', drumBus, tlp));
    this.pads = new Pads(ctx, this.auto.strip(ctx, 'pad', padBus, tlp));
    this.leads = new Leads(ctx, this.auto.strip(ctx, 'lead', leadBus, tlp));
    this.texture = new Texture(ctx, this.auto.strip(ctx, 'tex', texBus, tlp));
    await Promise.all([...this.acid.map((a) => a.ready), this.drums.ready()]);
    for (const s of this.slots) this.prepareNext(s);
    this.applyTune();
    this.applyStrips();
    { const v = this.gated(this.slots[0]).vox ?? null; this.vovov.prepare(v); this.vovov2.prepare(v ? twinPart(v) : null); }
  }

  /**
   * A station's stop (stations.ts): a new composer from `seed` at `at`, with `skipPhrases` phrases written and dropped
   * (a listener tuning in mid-stop hears what everyone else hears now). Before the first play it takes effect at once;
   * while playing, from the next phrase written. Auto travel stops (the station steers).
   */
  reseed(seed: number, at: { x: number; y: number }, skipPhrases = 0): void {
    this.pendingSeed = { seed: seed >>> 0, at: { ...at }, skip: Math.max(0, Math.min(512, Math.floor(skipPhrases))) };
    this.gmeld = null;
    this.travelling = false;
    if (this.seq) return;
    this.puck = { ...at };
    this.applySeed();
    this.slotCall = [this.path.length, this.path.length + 1];
    this.slots = [this.compose(), this.compose()];
    this.slotGen = [this.gen, this.gen];
    this.lastGenre = this.slots[0].genre;
    this.shown = { phrase: this.slots[0], slot: 0, row: 0, call: this.slotCall[0], next: this.slotCall[1], rows: 0, gen: this.gen };
  }
  private applySeed(): void {
    const p = this.pendingSeed;
    if (!p) return;
    this.pendingSeed = null;
    this.seed = p.seed;
    this.origin = { ...p.at };
    this.composer = new Composer(p.seed, p.at);
    this.path = [];
    this.gen++;
    const keep = this.puck;
    this.puck = { ...p.at };
    for (let i = 0; i < p.skip; i++) this.compose();
    this.puck = keep;
    this.composer.setBlend(blendAt(this.puck));
  }

  /** Move the puck on the genre matrix (and stop auto travel). Heard from the next phrase. */
  setPuck(x: number, y: number): void {
    this.gmeld = null;
    this.travelling = false;
    this.targets = { explore: null, playlist: null };
    this.puck = { x, y };
    this.composer.setBlend(blendAt(this.puck));
    this.rewriteNext();
  }

  /** Auto travel on (the free wander: any steering stops) or off (the puck stays). */
  setTravel(on: boolean): void { if (on) this.gmeld = null; this.travelling = on; this.targets = { explore: null, playlist: null }; this.fastLeft = 0; }

  /** How often atmospheric sections come: 0 none, 1 some, 2 lots. Heard from the next phrase. */
  setAtmos(level: AtmosLevel): void {
    if (level === this.atmosLevel && !this.legacy) return;
    this.atmosLevel = level;
    this.legacy = false;
    this.rewriteNext();
  }
  get atmos(): AtmosLevel { return this.atmosLevel; }

  /** vovov's boost (a playlist stop's `vox`; 1 is the genre matrix's own weight). Heard from the next phrase. */
  setVoxBoost(b: number): void { if (b === this.voxBoost) return; this.voxBoost = b; if (!this.legacy) this.rewriteNext(); }
  get vovovReport(): ReturnType<VoxLayer['report']> | null { return this.vovov?.report() ?? null; }

  /**
   * Steer auto travel toward a point on the matrix (a playlist's next stop or the genre map's pick), about 0.015 a
   * phrase, so the blend moves through the genres between; null goes back to the free wander. Kept moments stay exact
   * (each phrase's puck is in the path).
   */
  setTravelTarget(x: number | null, y?: number, o: { by?: SteerBy; fast?: boolean } = {}): void {
    const by = o.by ?? 'explore';
    const t = x === null || y === undefined ? null : { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
    this.targets[by] = t;
    if (!t) { if (by === 'playlist') this.fastLeft = 0; return; }
    this.gmeld = null;
    this.travelling = true;
    if (o.fast && by === 'playlist' && !this.targets.explore) {
      // A playlist's first stop: there before the first bar when nothing plays yet, else halfway at the next
      // phrase and there at the one after, so the station sounds like itself within a few seconds.
      if (!this.playing && !this.seq) { this.puck = { ...t }; this.fastLeft = 0; }
      else { this.puck = { x: (this.puck.x + t.x) / 2, y: (this.puck.y + t.y) / 2 }; this.fastLeft = 1; }
      this.composer.setBlend(blendAt(this.puck));
      this.rewriteNext();
    }
  }
  /** Whether Explore is steering (a playlist's steering waits while it does). */
  get exploring(): boolean { return this.targets.explore !== null; }
  /** How far the puck still is from a travel target (default: the one steering now; null: none). */
  travelLeft(by?: SteerBy): number | null {
    const t = by ? this.targets[by] : this.target2;
    return t ? Math.hypot(t.x - this.puck.x, t.y - this.puck.y) : null;
  }

  /** Where the master steers loudness to (LUFS): -14 for the fm page, -16 for the embed. Set before the first play. */
  setTarget(lufs: number): void { this.target = lufs; this.master?.setTarget(lufs); }

  /** null hands the meld back to the music; a number (0..4) holds it there. */
  setMeld(m: number | null): void { this.manualMeld = m; }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.master?.setVolume(this.volume);
  }

  private rewriteNext(): void {
    const seq = this.seq;
    // The phrase rewritten was one meld step: write that step again rather than skipping ahead.
    if (seq && this.gmeld && this.gmeld.k > 0) this.gmeld.k--;
    if (!seq) { this.slotCall = [this.path.length, this.path.length + 1]; this.slots = [this.compose(), this.compose()]; return; }
    this.slotCall[1 - seq.order] = this.path.length;
    this.slots[1 - seq.order] = this.compose();
    seq.setSong(this.song());
  }

  // [automation] EDM-style effect automation (automation.ts plans it from the sections, automationAudio.ts plays it).
  private auto = new AutoBinding();
  /** The stream's automation settings (sound.ts `automation`): heard from the next phrase. */
  setAutomation(a: import('./automation').AutomationSound): void { this.auto.settings = { ...a, moves: { ...a.moves } }; }
  /** A deck handing over (the page's crossfade): the outro move (bass cut, filters closing, echo-out) over `bars`. */
  automationOut(bars = 2): void { const p = this.shown.phrase; this.auto.outro(bars, p.tempo, p.genre); }
  /** beleb on the engines with their own bus (the stream's sound.eq.strips): pipip, wubuw, tumut, breaks, sasas, vovov.
   *  humuh, wawaw, tabat and ziriz share the pad and lead buses, and the atmosphere is a return: no EQ of their own. */
  setEq(strips: Partial<Record<string, import('../eq/design').BelebState>>): void {
    this.auto.setEq({ chip: strips.pipip, bass: strips.wubuw, drums: strips.tumut, breaks: strips.breaks, tex: strips.sasas, vox: strips.vovov });
  }
  /** kerek on the same own-bus engines (the stream's sound.fx), after each one's EQ. */
  setFx(strips: Partial<Record<string, import('../fx/rack').RackState>>): void {
    this.auto.setFx({ chip: strips.pipip, bass: strips.wubuw, drums: strips.tumut, breaks: strips.breaks, tex: strips.sasas, vox: strips.vovov });
  }
  // [/automation]

  /** Lite: fewer engines from the next phrase (vovov, the breaks layer and the atmosphere return stop). */
  setLite(on: boolean): void {
    this.lite = on;
    if (on) { this.vovov?.stop(); this.vovov2?.stop(); this.breaks?.stop(); for (const s of this.sends) s.node.gain.value = 0; }
  }
  get isLite(): boolean { return this.lite; }

  private pump(): void {
    const ctx = this.ctx, seq = this.seq, node = this.chip;
    if (!ctx || !seq || !node) return;
    const t0 = performance.now();
    // Audio running late: the next row's time already passed (an underrun on a slow device). Visible tabs only.
    if (this.nextTime < ctx.currentTime - 0.02 && !(typeof document !== 'undefined' && document.hidden) && this.strain.hit(t0)) this.onStrain?.();
    const hidden = typeof document !== 'undefined' && document.hidden;
    if (this.nextTime < ctx.currentTime - 0.005 && !hidden) this.st.behind++;
    const raw = this.lastPump ? (t0 - this.lastPump) / 1000 : 0;
    const gap = raw > 3 ? 0 : raw; // a tab that slept or a suspended context is not a struggling machine
    this.lastPump = t0;
    const ahead = hidden ? 1.2 : this.headroom.pump(t0 / 1000, hidden ? 0 : gap);
    this.st.ahead = ahead; this.st.lateTimers = this.headroom.late;
    while (this.nextTime < ctx.currentTime + ahead) {
      const tick = seq.next();
      if (tick.k === 0) this.row(tick.order, tick.row, this.nextTime, 15 / seq.tempo);
      node.port.postMessage({ type: 'tick', frame: Math.round(this.nextTime * ctx.sampleRate), ch: tick.ch });
      this.nextTime += tick.dur;
    }
    this.pumpTotal += performance.now() - t0;
    this.pumpCalls++;
  }

  /** A row starts at `t`: drums, wubuw, pads, the meld and, at a phrase's start, the next phrase written. */
  private row(slot: number, r: number, t: number, d: number): void {
    this.gridAt = { t, n: this.rowsPlayed, row: d };
    // `raw` as the composer wrote it (what is shown and kept), `p` as it sounds under the mix (gate.ts)
    const raw = this.slots[slot]!, p = this.gated(raw);
    if (r === 0) {
      this.slotRows[slot] = this.rowsPlayed;
      if (!this.fresh) {
        if (this.pendingSeed) this.applySeed();
        if (this.gmeld) { /* the meld moves the puck as it writes (compose) */ }
        else if (this.target2) { this.puck = this.fastLeft > 0 && !this.targets.explore ? { ...this.target2 } : steer(this.puck, this.target2); this.fastLeft = 0; this.composer.setBlend(blendAt(this.puck)); }
        else if (this.travelling) { this.puck = travel(this.rowsPlayed / 16, this.seed); this.composer.setBlend(blendAt(this.puck)); }
        this.slotCall[1 - slot] = this.path.length;
        this.slots[1 - slot] = this.compose();
        this.slotGen[1 - slot] = this.gen;
        this.seq!.setSong(this.song());
        this.prepareNext(this.slots[1 - slot]!);
        { const v = this.gated(this.slots[1 - slot]!).vox ?? null; this.vovov?.prepare(v); this.vovov2?.prepare(v ? twinPart(v) : null); }
      }
      this.seq!.groove = p.groove ? [...p.groove] : null;
      this.drums?.setKit(p.kit);
      void this.texture?.set(p.texture, t);
      for (const st of this.spaces) st.setTempo(p.tempo);
      if (p.genre !== this.lastGenre) { this.startTransition(p.tempo, this.slots[1 - slot]!.tempo, p.meld ? planMeld(p.meld.from, p.meld.to)?.fx : undefined); this.lastGenre = p.genre; this.onGenre?.(p.genre); }
      this.colourPhrase(p, this.gated(this.slots[1 - slot]!), t, ROWS * d);
    }
    this.auto.row(p, this.gated(this.slots[1 - slot]!), r, t, d, this.drums); // [automation] plan at the phrase start, events per row
    this.fresh = false;
    this.rowsPlayed++;
    this.now.push({ phrase: raw, slot, row: r, call: this.slotCall[slot], next: this.slotCall[1 - slot], rows: this.slotRows[slot], gen: this.slotGen[slot], at: t });
    if (r % 16 === 0) this.pads?.chord(p.padEngine, p.pad[r / 16] ?? [], t);
    this.leads?.row(p.lead, r, t, d);
    for (const h of p.drums[r] ?? []) this.drums?.hit(h, t);
    if (!this.lite) {
      this.vovov?.row(p.vox ?? null, r, t, p.tempo);
      this.vovov2?.row(p.vox ? twinPart(p.vox) : null, r, t, p.tempo);
    }
    if (r === 0) this.binaural?.follow(binauralOf(p.blend), t);
    this.transitionStep(t);

    const nextP = r + 1 < ROWS ? p : this.gated(this.slots[1 - slot]!);
    const step = p.acid[r], next = nextP.acid[(r + 1) % ROWS];
    const f = r / ROWS;
    const sw: Sweep = { cutoff: lerp(p.sweepFrom.cutoff, p.sweepTo.cutoff, f), res: lerp(p.sweepFrom.res, p.sweepTo.res, f), env: lerp(p.sweepFrom.env, p.sweepTo.env, f) };
    if (p.section === 'build') sw.cutoff = Math.min(1, sw.cutoff + 0.3 * f);
    if (p.section === 'break') sw.cutoff *= 0.6;
    this.meldNow = this.manualMeld ?? autoMeld(this.rowsPlayed / 16, this.seed);
    const sets = meldAt(this.meldNow, sw);
    sets.forEach((s, i) => {
      this.meldGain[i]!.gain.setTargetAtTime(s.gain, t, 0.04);
      for (const [id, v] of Object.entries(wubParams(s, p.acidness))) this.param(i, id, v, EPS[id] ?? 0.01);
    });
    const on = (n: number, vel: number) => { for (const x of this.acid) x.noteOn(n, vel, t); };
    const off = (n: number, at: number) => { for (const x of this.acid) x.noteOff(n, at); };
    if (!step || step.note === null) {
      if (this.held !== null) { off(this.held, t + 0.002); this.held = null; }
      return;
    }
    const vel = step.accent ? 1 : 0.6;
    if (this.held !== null) {
      if (this.held !== step.note) { on(step.note, vel); off(this.held, t + 0.004); }
    } else on(step.note, vel);
    if (step.slide && next && next.note !== null) this.held = step.note;
    else { off(step.note, t + d * step.len * 0.9 * (step.len === 1 ? 0.6 : 1)); this.held = null; }
  }

  /**
   * A phrase starts at `t` (lasting `dur`): its colour. Breaks at their blend weight (the loop rendered a phrase
   * ahead; the first one waits a phrase), sends into the atmosphere return, tumut and the bed ducked or swelled, all
   * on modom's curves: into an atmospheric run the send rises on 'exp', out of it it falls on 'log'. The layers load
   * the first time a phrase wants them.
   */
  private colourPhrase(p: Phrase, next: Phrase, t: number, dur: number): void {
    const ctx = this.ctx!, fx = p.fx;
    const wants = (f: Colour | undefined) => !this.lite && !!f && (!!f.brk || !!f.atmos || f.warp > 0.3 || f.air > 0.3);
    if (!this.colourLayers && (wants(fx) || wants(next.fx))) {
      this.colourLayers = import('./colourLayers');
      void this.colourLayers.then((m) => {
        if (!this.ctx || !this.breaksBus || !this.atmosBus) return;
        this.breaks = new m.BreaksLayer(this.ctx, this.auto.strip(this.ctx, 'breaks', this.breaksBus, this.tlp!)); // [automation] strip
        this.atmosReturn = new m.AtmosReturn(this.ctx, this.tlp!);
        this.atmosBus.connect(this.stripNodes.atmosphere ?? this.atmosReturn.input);
        this.stripNodes.atmosphere?.connect(this.atmosReturn.input);
        const f = this.slots.map((s) => s.fx?.brk).filter((b): b is NonNullable<typeof b> => !!b);
        for (const b of f) this.breaks.prepare(b);
      });
    }
    // Lite: no breaks and no send into the return (the phrase's breakdowns still thin tumut out).
    const brk = this.lite ? null : fx?.brk ?? null, warp = fx?.warp ?? 0, air = fx?.air ?? 0, at = fx?.atmos ?? null;
    this.breaks?.phrase(brk, t, dur, warp, brk?.mode === 'filtered');
    if (next.fx?.brk && !this.lite) this.breaks?.prepare(next.fx.brk);
    this.atmosReturn?.setWarp(warp);

    // The send into the return: a touch everywhere air or warp is, a lot in atmospheric phrases.
    const level = !fx || this.lite ? 0 : at ? 0.6 : Math.min(0.45, 0.08 * Math.sign(air + warp) + 0.2 * air + 0.25 * warp);
    // Each param's curve runs from where the last one was sent to (not its value now: the scheduler is ahead), and
    // ends inside the phrase so the next phrase's curve never overlaps it.
    const curve = (param: AudioParam, to: number, how: CurveShape) => {
      const from = this.aimed.get(param) ?? param.value;
      this.aimed.set(param, to);
      param.cancelScheduledValues(t);
      if (Math.abs(from - to) < 1e-3) { param.setValueAtTime(to, t); return; }
      const n = 32, c = new Float32Array(n);
      for (let i = 0; i < n; i++) c[i] = from + (to - from) * shape(how, i / (n - 1));
      try { param.setValueCurveAtTime(c, t, Math.max(0.05, dur * (at && !at.enter ? 0.9 : 0.5))); }
      catch { param.setTargetAtTime(to, t, dur * 0.2); }
    };
    const into = at && (at.enter || !this.lastAtmos), outOf = !at && this.lastAtmos;
    for (const s of this.sends) curve(s.node.gain, s.base * level, into ? 'exp' : outOf ? 'log' : 'scurve');

    // tumut ducks under the breaks (by their weight) and under atmosphere; the bed swells with air and warp.
    const dr = this.busGain.drums, tx = this.busGain.tex;
    const drum = HEADROOM * 0.7 * (1 - 0.55 * (brk && this.breaks ? brk.w : 0)) * (at ? (at.kind === 'dropout' ? 0 : at.kind === 'breakdown' ? 0.35 : 0.6) : 1);
    if (dr) curve(dr.gain, drum, at ? 'log' : 'scurve');
    if (tx) curve(tx.gain, HEADROOM * 0.5 * (1 + 0.6 * (at ? 1 : 0) + 0.5 * warp), at ? 'exp' : 'scurve');
    this.lastAtmos = !!at;
  }
  private lastAtmos = false;
  private aimed = new Map<AudioParam, number>();

  /** modom's transitions (modules/moods) between genres: the low-pass follows the transition's curve over its bars. */
  private startTransition(from: number, to: number, planned?: string): void {
    const id = planned ?? (to > from + 4 ? 'riser' : to < from - 4 ? 'filter-drop' : 'washout');
    const tr = (TRANSITIONS as Record<string, { name: string; bars: number; shape: CurveShape; release: string }>)[id]!;
    this.trans = { k: 0, bars: Math.min(8, tr.bars), shape: tr.shape, release: tr.release, name: tr.name, startBar: this.rowsPlayed / 16 };
  }

  private transitionStep(t: number): void {
    const tlp = this.tlp;
    if (!tlp) return;
    const tr = this.trans;
    if (!tr) return;
    const k = (this.rowsPlayed / 16 - tr.startBar) / tr.bars;
    if (k >= 1) { tlp.frequency.setTargetAtTime(18000, t, tr.release === 'snap' ? 0.02 : 0.4); this.trans = null; return; }
    // riser opens up from closed; drop and washout close down; the curve's shape is modom's.
    const c = shape(tr.shape, k);
    const amount = tr.name === 'Riser' || tr.name === 'Reverse swell' ? 1 - c : c;
    tlp.frequency.setTargetAtTime(18000 * (1200 / 18000) ** (amount * 0.85), t, 0.08);
  }

  private param(i: number, id: string, v: number, eps: number): void {
    const last = this.sent[i]![id];
    if (last !== undefined && Math.abs(last - v) <= eps) return;
    this.sent[i]![id] = v;
    this.acid[i]!.setParam(id, v);
  }

  private measure(): void {
    const an = this.analyser, ctx = this.ctx;
    if (!an || !ctx || !this.playing) return;
    const buf = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(buf);
    let pk = 0, sum = 0;
    for (const x of buf) { const a = Math.abs(x); if (a > pk) pk = a; sum += x * x; }
    const s = this.st;
    s.reads++;
    s.rms = Math.sqrt(sum / buf.length);
    if (s.rms < 1e-4) s.silentReads++;
    this.recent.push(pk);
    if (this.recent.length > 20) this.recent.shift();
    s.peakRecent = Math.max(...this.recent);
    if (performance.now() - this.startedWall > 1000) s.peak = Math.max(s.peak, pk);
    s.seconds = s.reads * 0.05;
    s.pumpMs = this.pumpCalls ? this.pumpTotal / this.pumpCalls : 0;
    s.pumpShare = this.pumpTotal / Math.max(1, performance.now() - this.startedWall);
    if (s.reads % 2 === 0) {
      const f = new Float32Array(an.frequencyBinCount);
      an.getFloatFrequencyData(f);
      this.spec ??= new Float64Array(f.length);
      for (let i = 0; i < f.length; i++) this.spec[i]! += 10 ** (f[i]! / 10);
      this.specReads++;
    }
  }

  stats(): FmStats { return { ...this.st }; }

  /** The averaged spectrum since Play, as band levels: how far 8-14 kHz and everything above 8 kHz sit under 200 Hz-2 kHz. */
  bands(): { mid: number; hi: number; above8k: number; hiUnderMid: number; above8kUnderMid: number; reads: number } | null {
    const s = this.spec, an = this.analyser;
    if (!s || !an) return null;
    const hz = (i: number) => (i * an.context.sampleRate) / an.fftSize;
    const sum = (a: number, b: number) => { let x = 0; for (let i = 0; i < s.length; i++) if (hz(i) >= a && hz(i) < b) x += s[i]!; return x; };
    const db = (x: number) => 10 * Math.log10(x / this.specReads);
    const mid = db(sum(200, 2000)), hi = db(sum(8000, 14000)), air = db(sum(8000, 24000));
    return { mid, hi, above8k: air, hiUnderMid: mid - hi, above8kUnderMid: mid - air, reads: this.specReads };
  }

  /** Keep what is sounding now, exactly: enough to play it again note for note (see moments.ts). */
  keep(): Moment {
    const st = this.state(), sh0 = this.shown;
    // Still sounding a phrase from before a station's reseed: keep from the first phrase after it (the new seed's).
    const sh = (sh0.gen ?? this.gen) === this.gen ? sh0 : { ...sh0, call: sh0.next };
    const last = Math.max(sh.call, sh.next);
    const info = { genre: st.genre, blend: st.blend, key: st.key, tempo: st.tempo, bar: st.bar, layers: st.layers, chords: st.chords, meldName: st.meldName };
    const now = new Date();
    return {
      v: this.path.slice(0, last + 1).some((pt) => pt.length >= 3) ? 2 : 1, id: `m-${now.getTime().toString(36)}`, name: momentName(info), savedAt: now.toISOString(),
      seed: this.seed, origin: { ...this.origin }, path: this.path.slice(0, last + 1).map((pt) => [...pt] as PathPoint),
      sounding: sh.call, next: sh.next, rows: sh.rows, meld: this.manualMeld, travel: this.travelling, info,
    };
  }

  /**
   * Play a kept moment from the start of its phrase. `hold` keeps the puck where it was (auto travel off); otherwise
   * the journey carries on from there as it did (the same seed and clock give the same path).
   */
  async load(m: Moment, hold = true): Promise<void> {
    // Held: the phrase after it is written at the same spot too (it was written for the travelling puck).
    if (hold && m.next > m.sounding) { const path = m.path.map((pt) => [...pt] as PathPoint); path[m.next] = [...path[m.sounding]!] as PathPoint; m = { ...m, path }; }
    const r = rebuild(m);
    if (this.playing && this.ctx && this.master) {
      this.master.fadeOut(0.12);
      await new Promise((ok) => setTimeout(ok, 140));
      this.halt();
    }
    this.seed = m.seed;
    this.origin = { ...m.origin };
    this.composer = r.composer;
    this.path = m.path.slice(0, Math.max(m.sounding, m.next) + 1).map((pt) => [...pt] as PathPoint);
    const here = m.path[m.sounding]!;
    this.puck = { x: here[0], y: here[1] };
    // A moment kept before the colour pass plays on as it was written then; with it, at its atmosphere level.
    this.legacy = here.length === 2;
    if (here.length >= 3) this.atmosLevel = here[2] as AtmosLevel;
    this.voxBoost = here[3] ?? 1;
    this.targets = { explore: null, playlist: null };
    this.fastLeft = 0;
    this.gmeld = null;
    if (hold) this.composer.setBlend(blendOfPoint(here));
    this.travelling = !hold && m.travel;
    this.manualMeld = m.meld;
    this.slots = [r.sounding, r.next];
    this.slotCall = [m.sounding, m.next];
    this.slotRows = [m.rows, 0];
    this.rowsPlayed = m.rows;
    this.fresh = true;
    this.lastGenre = r.sounding.genre;
    this.trans = null;
    this.breaks?.stop();
    if (this.tlp && this.ctx) this.tlp.frequency.setValueAtTime(18000, this.ctx.currentTime);
    this.shown = { phrase: r.sounding, slot: 0, row: 0, call: m.sounding, next: m.next, rows: m.rows };
    if (this.seq) {
      this.seq = new Sequencer(this.song());
      this.chip?.port.postMessage({ type: 'flush' });
      this.drums?.clear();
      await this.pads?.ready(r.sounding.padEngine);
    }
    await this.play();
  }

  /** Stop the scheduler at once (for a jump to a kept moment): voices off, nothing faded. */
  private halt(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const a of this.acid) a.allOff();
    this.pads?.stop();
    this.leads?.stop();
    this.vovov?.stop();
    this.vovov2?.stop();
    if (this.ctx) this.binaural?.stop(this.ctx.currentTime);
    this.held = null;
    this.now = [];
  }

  /** For a session recording the page on the dev server (window.ozoFm.audio()). */
  audio(): { context: AudioContext | null; master: AnalyserNode | null; balab: Balab | null } { return { context: this.ctx, master: this.analyser, balab: this.master }; }

  /** The bar grid (jam on air quantizes to it): a row's AudioContext time, its number (row 0 starts a bar, 16 to a bar)
   *  and a row's length in seconds; null while stopped. */
  grid(): { t: number; n: number; row: number } | null { return this.playing && this.gridAt ? { ...this.gridAt } : null; }

  state(): FmState {
    const ctx = this.ctx;
    if (ctx) while (this.now.length && this.now[0]!.at <= ctx.currentTime) this.shown = this.now.shift()!;
    const p = this.shown.phrase;
    const fx = p.fx;
    const layers = [p.lead ? p.lead.voice : 'pipip', p.acid.length ? 'wubuw' : '', p.drums.some((r) => r.length) ? 'tumut' : '', fx?.brk && this.breaks ? 'tumut breaks' : '', p.pad.length ? p.padEngine : '', p.vox ? 'vovov' : '', p.texture ? 'sasas' : ''].filter(Boolean).join(' · ');
    return {
      playing: this.playing, key: p.key, tempo: p.tempo, bar: Math.floor(Math.max(0, this.rowsPlayed - this.now.length) / 16) + 1,
      section: p.section, chords: p.chords.join(' · '), genre: p.genre,
      blend: p.blend.length > 1 ? p.blend.map((b) => `${Math.round(b.w * 100)}% ${b.label}`).join(' · ') : p.genre,
      puck: { ...this.puck }, travel: this.travelling, meld: this.meldNow, meldAuto: this.manualMeld === null, meldName: meldName(this.meldNow), layers,
      atmos: this.legacy ? 'As kept' : ATMOS_LABELS[this.atmosLevel], atmosNow: fx?.atmos ? fx.atmos.kind : null, exploring: this.exploring,
      melding: p.meld && (p.meld.s < 1 || this.gmeld) ? { ...p.meld } : this.gmeld ? { from: this.gmeld.plan.from.id, to: this.gmeld.plan.to.id, s: 0 } : null,
    };
  }

  /** Voices written for the phrase now sounding (the performance overlay): pipip's channels with notes, wubuw's two
   *  meld voices, tumut's drum voices, the pad chord's notes, the breaks loop, vovov and the sasas bed. 0 when stopped. */
  voices(): number {
    if (!this.playing) return 0;
    this.state();
    return voiceCount(this.shown.phrase, !!(this.shown.phrase.fx?.brk && this.breaks), this.acid.length || 2);
  }
  /** Engines sounding this phrase (pipip, wubuw, tumut, the breaks, a pad engine, vovov, sasas). 0 when stopped. */
  engines(): number { return this.playing ? this.state().layers.split(' · ').filter(Boolean).length : 0; }

  signal(): HoloSignal { return this.reader.read(this.analyser, this.ctx?.sampleRate ?? 48000, this.playing); }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** One phrase of travel toward a target: about 0.015 of the matrix, landing on it when that close. */
function steer(p: { x: number; y: number }, to: { x: number; y: number }): { x: number; y: number } {
  const dx = to.x - p.x, dy = to.y - p.y, d = Math.hypot(dx, dy), step = 0.015;
  return d <= step ? { ...to } : { x: p.x + (dx / d) * step, y: p.y + (dy / d) * step };
}

/** modom's transition curves (the same maths as modules/moods/model's shape; copied so moods.json stays out of the page). */
type CurveShape = 'linear' | 'exp' | 'log' | 'scurve' | 'late';
function shape(name: CurveShape, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  switch (name) {
    case 'linear': return x;
    case 'exp': return (2 ** (4 * x) - 1) / 15;
    case 'log': return 1 - (2 ** (4 * (1 - x)) - 1) / 15;
    case 'scurve': return x * x * (3 - 2 * x);
    case 'late': return x * x * x;
  }
}

/** Who steers travel: the genre map's Explore or a playing playlist. */
export type SteerBy = 'explore' | 'playlist';

interface Shown { phrase: Phrase; slot: number; row: number; call: number; next: number; rows: number; gen?: number }

/** Voices a phrase writes: pipip's channels with a note, wubuw's meld voices, tumut's distinct drum voices, the most
 *  pad notes in a bar, plus one each for the breaks loop, vovov and sasas. */
export function voiceCount(p: Pick<Phrase, 'rows' | 'acid' | 'drums' | 'pad' | 'texture'> & { vox?: unknown }, breaks: boolean, meldVoices = 2): number {
  const chans = new Set<number>();
  for (const row of p.rows) row.split('|').forEach((c, i) => { if (/^[A-G][-#]\d/.test(c)) chans.add(i); });
  const drums = new Set<string>();
  for (const hits of p.drums) for (const h of hits) drums.add(h.v);
  const pad = p.pad.reduce((m, ch) => Math.max(m, ch.length), 0);
  return chans.size + (p.acid.length ? meldVoices : 0) + drums.size + pad + (breaks ? 1 : 0) + (p.vox ? 1 : 0) + (p.texture ? 1 : 0);
}
