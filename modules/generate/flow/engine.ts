/**
 * FlowSource: genre- and mood-driven procedural music. Same AudioSource shape
 * as Merope's demo source (src/audio/demoSource.ts), so any visual that reads
 * AudioFrames (spectrum, waveform, Iris) can follow it.
 *
 * Graph: voices -> bus -> lowpass (cutoff/Q) -> dry + echo + reverb -> volume
 *        -> compressor -> analyser -> speakers. Drums sit on their own gain
 *        into the bus; the bass is one persistent mono voice; a looping noise
 *        bed sits on the bus.
 *
 * What plays is a weight map over anchors (moods and genres). A blend moves
 * the weights from one map to another; continuous params are weighted means,
 * drums morph by fixed per-tick ranks (Grids-style), and the discrete parts
 * (mode, bass line, step grid) follow the leading anchor and switch only at a
 * bar line, inside the filter tunnel at the blend's midpoint.
 */

import {
  computeBands, computeLevel, computePeak, computeSpectrum,
  createBeatState, detectBeat, downsampleWaveform, smoothSpectrum,
} from './audio/features';
import { createEmptyFrame, silenceFrame, SPECTRUM_SIZE, type AudioFrame, type AudioSource, type BeatState } from './audio/types';
import {
  applySoundscape, applyTint, centroid, crossfadeProgress, flowSoundscape, flowWeights, laneFactor, leaderOf, lerp, mixParams,
  mixWeights, padWeights, smoothstep, timeOfDayTint, tunnelDepth, tunnelShape, ultradian, type Place, type Weights,
} from './blend';
import { binauralPair, DEFAULT_BINAURAL, resolveBeat, type BinauralSettings } from './binaural';
import { DEFAULT_LANGUAGE } from './genres';
import { ALL_PARTS, laneAllowed, readParts, type FlowParts } from './parts';
import {
  keyName, parseChord, pc, pitchClasses, planModulation, relatedKeys, sameKey, transposePlan, voiceLead, type Chord, type Key, type ModStep,
} from './harmony';
import type { BlockState } from './mix';
import { CYCLE_TICKS, LANES, expandLane, makeRanks, mulberry32, parseBassLine, parseLane, type BassSlot, type Hit } from './lanes';
import { TICKS_PER_BEAT, feltTarget, fold, octaveOf, slew, stepTicks, type Octave } from './clock';
import { fieldDegrees, MODES, midiToHz, scaleNote } from './scales';
import type { Anchor, HarmonyLanguage, LaneName, ModeName, ModStyle, Params } from './types';

/** The pad's voice-leading range (MIDI), fixed so voices persist across key changes. */
const PAD_LOW = 50;
const PAD_HIGH = 74;
/** Bars of recent drum hits kept for the sequencer's history strip. */
const HISTORY_BARS = 12;
/** Seconds of tunnel-free settling for pad moves. */
const PAD_GLIDE = 4;

interface Prepared {
  anchor: Anchor;
  /** Lane hits expanded to the 64-tick cycle, indexed by octave + 1 (k = -1, 0, 1). */
  lanes: Partial<Record<LaneName, Hit[][]>>;
  bass: BassSlot[];
}

/** What the UI shows and what to watch during a blend. */
export interface Snapshot {
  /** Audio-clock seconds of this tick. */
  time: number;
  leader: string;
  mode: ModeName;
  key: Key;
  keyName: string;
  chord: string;
  /** Where the key is heading (end of the modulation plan), if anywhere. */
  next: Key | null;
  /** Bars counted since start; changes on every bar line. */
  bar: number;
  /** Discrete changes on the latest bar line. */
  events: ('leader' | 'key' | 'mode')[];
  /** Weighted energy of what plays (pad centroid), 0..1. */
  energy: number;
  felt: number;
  played: number;
  progress: number;
  tunnel: number;
  soundscape: number;
  weights: Weights;
  params: Params;
}

/** The small state a host (Merope, a menu-bar app) needs for a now-playing card. */
export interface NowPlaying {
  playing: boolean;
  mood: string;
  flow: number | null;
  leader: string;
  leaderName: string;
  key: string;
  mode: ModeName;
  chord: string;
  tempo: number;
}

export interface SeqLane { name: string; cells: { prob: number; vel: number; changing: number }[] }
export interface SeqView { lanes: SeqLane[]; step: number; history: number[][][] }

const VIEW_LANES: readonly LaneName[] = ['kick', 'snare', 'clap', 'hat', 'openHat', 'rim', 'shaker', 'stab'];

function makeNoise(ctx: AudioContext, seconds: number, smooth: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i += 1) {
    last = last * smooth + (Math.random() * 2 - 1) * (1 - smooth);
    data[i] = last;
  }
  return buffer;
}

/** A soft generated hall: decaying stereo noise, no files. */
function makeImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3);
  }
  return buffer;
}

/** A repeatable 0..1 number for (seed, a, b): the pluck motif. */
function hash(seed: number, a: number, b: number): number {
  return mulberry32(seed * 7919 + a * 131 + b * 17 + 3)();
}

function prepare(anchor: Anchor): Prepared {
  const lanes: Prepared['lanes'] = {};
  for (const [lane, pattern] of Object.entries(anchor.lanes) as [LaneName, string][]) {
    const hits = parseLane(pattern);
    lanes[lane] = [expandLane(hits, -1), expandLane(hits, 0), expandLane(hits, 1)];
  }
  return { anchor, lanes, bass: parseBassLine(anchor.bassLine) };
}

/**
 * Drum voices from outside the engine (ozo fork): ozo's sample layer. `trigger` returns true when it played the hit,
 * false to let the engine's own synth voice play it (no buffer ready, no sample for that lane, a failure).
 */
export interface DrumVoices {
  trigger(lane: LaneName, time: number, vel: number, ctx: AudioContext, out: AudioNode): boolean;
}

/**
 * A listener's steering on top of the blend (ozo fork): multipliers and offsets on the mixed params, glided so a move
 * is a crossfade, never a cut. NEUTRAL leaves the music as written.
 */
export interface Tilt {
  /** Master lowpass multiplier (brightness), capped at 8 kHz. */
  cutoff: number;
  /** Pluck density multiplier. */
  density: number;
  /** Probability multiplier for every lane but the kick (busier or sparser drums). */
  lanes: number;
  /** Added to the echo and reverb send. */
  space: number;
  /** Added to the master Q, capped at 0.9 (resonance stays low). */
  resonance: number;
  /** Bass filter envelope multiplier (tension, bite). */
  bassEnv: number;
  /** Noise bed multiplier. */
  noise: number;
  /** Added vinyl crackle (static). */
  crackle: number;
  /** Pad level multiplier. */
  pad: number;
}
export const NEUTRAL_TILT: Tilt = { cutoff: 1, density: 1, lanes: 1, space: 0, resonance: 0, bassEnv: 1, noise: 1, crackle: 0, pad: 1 };

/**
 * Chords from outside the engine (ozo fork): Generate's harmony lane, fed by theory. Asked at every bar line;
 * null keeps the engine's own progression. `pcs` lists the chord's pitch classes, root first.
 */
export interface ExternalChord { root: number; pcs: number[]; name: string }
export interface ExternalHarmony { chordAt(bar: number): ExternalChord | null }

/**
 * ozo fork: Generate's tonal parts played by other engines (the voices layer, generate/voices). `owns(part, time)`
 * says whether the built-in voice sits out for a note at `time`; the event hooks get the notes, with the layer's level
 * (the built-in voice's own level param, 0..1) and a velocity from the dynamics. `bar` and `step` carry the clock,
 * `pump` runs with the scheduler so engines schedule on the same lookahead.
 */
export type MelodicPart = 'bass' | 'pad' | 'lead';
export interface MelodicBar { bar: number; time: number; barSeconds: number; tempo: number; root: number; pcs: number[]; chord: string; tonic: number; mode: string; energy: number; leader: string }
export interface MelodicVoices {
  owns(part: MelodicPart, time: number): boolean;
  pad?(e: { time: number; notes: number[]; vel: number; duration: number; level: number; stab: boolean }): void;
  lead?(e: { time: number; note: number; vel: number; duration: number; level: number }): void;
  /** note null: a rest (release). slide: glide into this note from the last. */
  bass?(e: { time: number; note: number | null; vel: number; slide: boolean; glide: number; level: number }): void;
  bar?(e: MelodicBar): void;
  step?(e: { time: number; step: number; stepSeconds: number; root: number; pcs: number[]; tonic: number; energy: number; density: number }): void;
  pump?(now: number, horizon: number): void;
}

/** Test seams: a fake AudioContext and no real timers. ozo fork: drum voices and the home tonic. */
export interface FlowOptions {
  context?: () => AudioContext;
  timers?: boolean;
  /** Sample (or other) drum voices; the synth voice plays whatever they decline. */
  voices?: DrumVoices;
  /** Chords from outside (the harmony lane). The bass then plays the chord's own tones on its roots. */
  harmony?: ExternalHarmony;
  /** Called at the bar line where the sounding chord changes. */
  onChord?: (chord: Chord, bar: number, time: number) => void;
  /** Home tonic as a pitch class (0 C .. 11 B); default 9 (A), as upstream. */
  tonic?: number;
  /** Tonal parts played elsewhere (see MelodicVoices). */
  melodic?: MelodicVoices;
  /** ozo fork: a stage between the duck and the filter (modom's macros: filter, space, grit, width, transitions). */
  insert?: (ctx: BaseAudioContext) => { input: AudioNode; output: AudioNode } | null;
}

/** Seconds of audio scheduled ahead: short when visible (tight response), longer when the tab is hidden. */
const LOOKAHEAD = 0.2;
const LOOKAHEAD_HIDDEN = 1.5;

/**
 * A timer that keeps ticking in background tabs: a tiny worker posts every
 * 25 ms (worker timers are not throttled like the page's). Falls back to
 * setInterval where workers are unavailable.
 */
function startTimer(fn: () => void): () => void {
  try {
    const code = 'let id=setInterval(()=>postMessage(0),25);onmessage=()=>{clearInterval(id);close()}';
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = fn;
    const backup = window.setInterval(fn, 250);
    return () => { worker.postMessage(0); worker.terminate(); window.clearInterval(backup); };
  } catch {
    const id = window.setInterval(fn, 25);
    return () => window.clearInterval(id);
  }
}

export class FlowSource implements AudioSource {
  readonly id = 'flow';
  readonly label = 'Flow';

  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private bus: GainNode | null = null;
  /** ozo fork: between the bus and the master filter, so a chip tune can play over Generate ducked. */
  private duckNode: GainNode | null = null;
  private drumBus: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private volumeNode: GainNode | null = null;
  /** False when the host lent its own AudioContext (options.context): then pause never suspends it and dispose never
   *  closes it; dispose only stops this engine's sources and disconnects its nodes (the broadcast station shares one
   *  context across decks, and closing it silenced the stream). */
  private ownsContext = true;
  /** This engine's never-ending sources and its output chain, stopped and disconnected on dispose. */
  private owned: AudioNode[] = [];
  private echo: DelayNode | null = null;
  private echoFb: GainNode | null = null;
  private echoSend: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private noiseGain: GainNode | null = null;
  private bedFilter: BiquadFilterNode | null = null;
  private noise: AudioBuffer | null = null;
  private bassOsc: OscillatorNode[] = [];
  private bassMix: GainNode[] = [];
  private bassFilter: BiquadFilterNode | null = null;
  private bassAmp: GainNode | null = null;
  private openHatGain: GainNode | null = null;

  private frequencyData = new Uint8Array(0);
  private timeData = new Float32Array(0);
  private scratch = new Float32Array(SPECTRUM_SIZE);
  private frame = createEmptyFrame();
  private beatState: BeatState = createBeatState();

  private stopTimer: (() => void) | null = null;
  private failures = 0;
  private readonly options: FlowOptions;
  /** ozo fork: the short pitched parts that may sound (parts.ts; the stream cockpit switches them). */
  private parts: FlowParts = { ...ALL_PARTS };
  /** ozo fork: switch pluck, rim, chime and stab on or off (missing: on). Heard from the next note. */
  setParts(p: Partial<FlowParts>): void { this.parts = readParts(p); }
  get partsNow(): FlowParts { return { ...this.parts }; }
  private running = false;
  private nextTickTime = 0;
  private tick = 0;
  private seed = 11;
  private rand = mulberry32(11);
  private ranks = makeRanks(11);

  private readonly anchors = new Map<string, Prepared>();
  private readonly places = new Map<string, Place>();
  private readonly genrePlaces: Place[] = [];
  private from: Weights;
  private to: Weights;
  private fadeStart = 0;
  private fadeSeconds = 0;
  private depth = 0;
  private overrides: Partial<Params> = {};
  // ozo fork: the listener's tilt, glided from one value to the next.
  private tiltFrom: Tilt = { ...NEUTRAL_TILT };
  private tiltTo: Tilt = { ...NEUTRAL_TILT };
  private tiltStart = 0;
  private tiltSeconds = 0;
  private tiltNow: Tilt = { ...NEUTRAL_TILT };
  private tiltSettled = true;
  /** ozo fork: the sounding chord came from options.harmony. */
  private external = false;
  private soundscapeTarget = 0;
  private soundscapeNow = 0;
  private lastTickSeconds = 0.1;
  private volume = 0.7;
  private felt: number;
  private leader: string;
  private mode: ModeName;
  private leaderBars = 0;
  private lastBass: BassSlot = null;
  // Harmony: the sounding key, where the user wants it, and the plan between.
  private key: Key;
  private homeTonic = 9;
  private modeLock: ModeName | null = null;
  private style: ModStyle | 'auto' = 'auto';
  private plan: ModStep[] = [];
  private planTarget: Key | null = null;
  private stepEvery = 2;
  private sinceStep = 0;
  private prep: Chord | null = null;
  private chord: Chord;
  private dropPcs: number[] = [];
  private padVoices: number[] = [];
  private dipCentre = 0;
  private dipWidth = 0;
  private wanderKey: Key | null = null;
  /** After a key move by the user, no wandering until this bar. */
  private wanderHold = 0;
  private barCount = 0;
  private barEvents: Snapshot['events'] = [];
  // Mood and flow: the top-level controls. A genre or pad pick overrides them until the next mood or flow move.
  private moodId: string;
  private flow: number | null = null;
  private flowS = 0;
  // Cycle and binaural.
  private ultradianStart: number | null = null;
  private binaural: BinauralSettings = DEFAULT_BINAURAL;
  private binNodes: { osc: OscillatorNode[]; gain: GainNode } | null = null;
  // Sequencer view: what fired this bar, and the last few bars.
  private barHits: number[][] = VIEW_LANES.map(() => new Array(16).fill(0));
  private hitHistory: number[][][] = [];
  private listeners = new Set<(now: NowPlaying) => void>();
  private last: Snapshot;
  tintByTime = false;

  constructor(anchors: readonly Anchor[], start: Anchor, options: FlowOptions = {}) {
    this.options = options;
    if (options.tonic !== undefined) this.homeTonic = pc(Math.round(options.tonic));
    for (const a of anchors) {
      this.anchors.set(a.id, prepare(a));
      const place = { id: a.id, energy: a.energy, warmth: a.warmth };
      this.places.set(a.id, place);
      if (a.kind === 'genre') this.genrePlaces.push(place);
    }
    this.from = { [start.id]: 1 };
    this.to = { [start.id]: 1 };
    this.leader = start.id;
    this.mode = start.mode;
    this.moodId = start.id;
    this.key = { tonic: this.homeTonic, mode: start.mode };
    this.chord = parseChord('1', this.key);
    this.felt = fold(start.params.tempo);
    this.last = {
      time: 0, leader: start.id, mode: start.mode, key: this.key, keyName: keyName(this.key), chord: this.chord.name, next: null,
      bar: 0, events: [], energy: start.energy, felt: this.felt, played: start.params.tempo, progress: 1,
      tunnel: 0, soundscape: 0, weights: this.to, params: start.params,
    };
  }

  private now(): number {
    return this.ctx ? this.ctx.currentTime : performance.now() / 1000;
  }

  private progress(): number {
    return crossfadeProgress(this.fadeStart, this.now(), this.fadeSeconds);
  }

  /** Blend from wherever the music is now to a weight map over `seconds`. */
  blendTo(target: Weights, seconds: number, tunnel = true): void {
    const t = this.progress();
    this.from = mixWeights(this.from, this.to, smoothstep(t));
    this.to = mixWeights(target, {}, 0);
    this.depth = tunnel ? tunnelDepth(this.from, this.to, this.places) : 0;
    this.fadeStart = this.now();
    this.fadeSeconds = seconds;
  }

  /**
   * A listening mood (or, kept for older callers, any anchor). With a flow set,
   * the mood colours a point on the genre space chosen by the flow; without one
   * it plays as written. A genre anchor is a manual pick: it clears the flow.
   */
  setMood(anchor: Anchor | string, seconds?: number): void {
    const a = typeof anchor === 'string' ? this.anchors.get(anchor)?.anchor : anchor;
    if (!a) return;
    this.overrides = {};
    if (a.kind === 'genre') {
      this.flow = null;
      this.blendTo({ [a.id]: 1 }, seconds ?? a.crossfade);
      return;
    }
    this.moodId = a.id;
    this.blendTo(this.flowTarget(), seconds ?? a.crossfade);
  }

  /** Flow: 0 calm .. 0.5 deep focus .. 1 energised. Walks the genre space along the mood's warmth. */
  setFlow(flow: number, seconds = 12): void {
    this.flow = Math.max(0, Math.min(1, flow));
    this.overrides = {};
    this.blendTo(this.flowTarget(), seconds, seconds > PAD_GLIDE);
  }

  private flowTarget(): Weights {
    const mood = this.anchors.get(this.moodId)!.anchor;
    this.flowS = this.flow === null ? 0 : flowSoundscape(this.flow);
    return this.flow === null ? { [mood.id]: 1 } : flowWeights(mood.id, mood.warmth, this.flow, this.genrePlaces);
  }

  /** Any weight map over anchors (genres, moods), e.g. from a mix. Clears the flow. */
  setWeights(weights: Weights, seconds: number): void {
    this.flow = null;
    this.flowS = 0;
    this.overrides = {};
    this.blendTo(weights, seconds);
  }

  /** A point on the energy x warmth pad: neighbouring genres share by distance. */
  setPoint(energy: number, warmth: number, seconds = PAD_GLIDE): void {
    this.overrides = {};
    this.flow = null;
    this.flowS = 0;
    this.blendTo(padWeights(energy, warmth, this.genrePlaces), seconds, seconds > PAD_GLIDE);
  }

  /** ozo fork: steer the music on top of whatever plays; glides over `seconds` from where it is now. */
  setTilt(tilt: Partial<Tilt>, seconds = 6): void {
    this.tiltFrom = { ...this.tiltNow };
    this.tiltTo = { ...NEUTRAL_TILT, ...tilt };
    this.tiltStart = this.now();
    this.tiltSeconds = Math.max(0, seconds);
    this.tiltSettled = false;
  }

  /** The tilt as it sounds now. */
  tilt(): Tilt { return { ...this.tiltNow }; }

  private glideTilt(time: number): Tilt {
    if (this.tiltSettled) return this.tiltNow;
    const k = smoothstep(crossfadeProgress(this.tiltStart, time, this.tiltSeconds));
    if (k >= 1) { this.tiltNow = { ...this.tiltTo }; this.tiltSettled = true; return this.tiltNow; }
    const out = { ...this.tiltTo };
    for (const key of Object.keys(out) as (keyof Tilt)[]) out[key] = lerp(this.tiltFrom[key], this.tiltTo[key], k);
    this.tiltNow = out;
    return out;
  }

  /** 0 = music as written .. 1 = soundscape. Glides over a few seconds. */
  setSoundscape(s: number): void {
    this.soundscapeTarget = Math.max(0, Math.min(1, s));
  }

  /** The home tonic (pitch class, or any MIDI note). The key walks there in the current modulation style. */
  setTonic(note: number): void {
    this.homeTonic = pc(Math.round(note));
    this.wanderKey = null;
    this.wanderHold = this.barCount + 32;
  }

  /**
   * Transpose the home key by semitones: through fifths (one note changes per
   * step) or by semitones (each step under a filter dip). `glide` is the time
   * the whole move should take, spread over its steps (at least a bar each).
   */
  transpose(semitones: number, via: 'fifths' | 'semitones', glide = 16): void {
    const steps = transposePlan(this.key, semitones, via);
    if (!steps.length) return;
    this.homeTonic = steps[steps.length - 1].key.tonic;
    this.wanderKey = null;
    this.wanderHold = this.barCount + 32;
    this.setPlan(steps, glide);
  }

  /** Lock the mode (null = follow the music). 'ladder' walks one note at a time; 'jump' switches at a bar line under a dip. */
  setMode(mode: ModeName | null, approach: 'ladder' | 'jump' = 'ladder', glide = 16): void {
    this.modeLock = mode;
    this.wanderHold = this.barCount + 32;
    if (!mode) return;
    const target = { tonic: this.key.tonic, mode };
    const steps = approach === 'jump'
      ? (sameKey(this.key, target) ? [] : [{ key: target, dip: true, changed: pitchClasses(target).filter((p) => !pitchClasses(this.key).includes(p)) }])
      : planModulation('fixed', this.key, target);
    this.setPlan(steps, glide);
  }

  /** 'auto' follows the leading genre's harmonic language. */
  setModulation(style: ModStyle | 'auto'): void {
    this.style = style;
    this.planTarget = null;
  }

  /** Where the key should be heading: home tonic (or a wander key), the locked mode or the (incoming) leader's. */
  private desiredKey(): Key {
    const t = this.progress();
    // Mid-blend, head for the incoming leader's mode so the steps finish inside the tunnel.
    const incoming = t > 0.25 && t < 1 ? leaderOf(this.to, null) ?? this.leader : this.leader;
    const mode = this.modeLock ?? this.wanderKey?.mode ?? this.anchors.get(incoming)!.anchor.mode;
    return { tonic: this.wanderKey?.tonic ?? this.homeTonic, mode };
  }

  private currentStyle(): ModStyle {
    return this.style === 'auto' ? this.language().style : this.style;
  }

  /** Play these steps first, then whatever the current style needs to reach the desired key. */
  private setPlan(steps: ModStep[], glide: number): void {
    const desired = this.desiredKey();
    const end = steps.length ? steps[steps.length - 1].key : this.key;
    this.plan = [...steps, ...planModulation(this.currentStyle(), end, desired)];
    this.planTarget = desired;
    this.sinceStep = 0;
    const bar = this.barSeconds();
    this.stepEvery = Math.max(1, Math.round(glide / Math.max(1, steps.length) / bar));
  }

  private barSeconds(): number {
    return (16 * stepTicks(octaveOf(this.written(this.leader), this.felt)) * 60) / this.felt / TICKS_PER_BEAT;
  }

  setBinaural(settings: BinauralSettings): void {
    this.binaural = settings;
    this.applyBinaural();
  }

  setUltradian(on: boolean): void {
    this.ultradianStart = on ? (this.ultradianStart ?? this.now()) : null;
  }

  /** Apply a mix (see mix.ts) with a smooth blend. */
  loadMix(state: BlockState, seconds = 20): void {
    if (state.seed !== undefined) this.setSeed(state.seed);
    if (state.volume !== undefined) this.setVolume(state.volume);
    if (state.modulation !== undefined) this.setModulation(state.modulation);
    if (state.key) { this.setTonic(state.key.tonic); this.setMode(state.key.mode, 'ladder', seconds); }
    if (state.binaural) this.setBinaural({ ...this.binaural, ...state.binaural, band: state.binaural.band as BinauralSettings['band'] });
    if (state.cycle) { this.tintByTime = state.cycle.timeOfDay; this.setUltradian(state.cycle.ultradian); }
    if (state.mood) this.moodId = state.mood;
    if (state.genre && 'weights' in state.genre) this.setWeights(state.genre.weights, seconds);
    else if (state.genre) this.setPoint(state.genre.point.energy, state.genre.point.warmth, seconds);
    else if (state.flow !== undefined) this.setFlow(state.flow, seconds);
    else if (state.mood) this.setMood(state.mood, seconds);
    if (state.soundscape !== undefined) this.setSoundscape(state.soundscape);
    if (state.tempo !== undefined) this.patch({ tempo: state.tempo });
  }

  /** Small host API: start and stop are play and pause. */
  start(): Promise<void> { return this.play(); }
  stop(): void { this.pause(); }

  getState(): NowPlaying {
    const lead = this.anchors.get(this.leader)!.anchor;
    return {
      playing: this.running, mood: this.moodId, flow: this.flow, leader: lead.id, leaderName: lead.name,
      key: keyName(this.key), mode: this.key.mode, chord: this.chord.name, tempo: Math.round(this.last.played),
    };
  }

  /** Called on bar lines where the leader, key or mode changed. Returns an unsubscribe. */
  onNowPlaying(fn: (now: NowPlaying) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The drum lanes (and bass) on the leader's grid: blended probability now, how much each step is still moving, and recent bars. */
  sequencer(): SeqView {
    const w = this.last.weights;
    const lanes: SeqLane[] = [];
    VIEW_LANES.forEach((lane) => {
      const cells = [];
      let any = 0;
      for (let step = 0; step < 16; step += 1) {
        const now = this.laneProb(lane, step, w);
        const target = this.laneProb(lane, step, this.to);
        any += now.prob + target.prob;
        cells.push({ prob: now.prob, vel: now.vel, changing: Math.abs(target.prob - now.prob) });
      }
      if (any > 0) lanes.push({ name: lane === 'openHat' ? 'open' : lane, cells });
    });
    const bass = this.anchors.get(this.leader)!.bass;
    lanes.push({ name: 'bass', cells: bass.map((b) => ({ prob: b === null ? 0 : b === 'hold' ? 0.25 : 1, vel: 1, changing: 0 })) });
    const st = stepTicks(octaveOf(this.written(this.leader), this.felt));
    return { lanes, step: Math.floor(this.tick / st) % 16, history: this.hitHistory };
  }

  private laneProb(lane: LaneName, step: number, w: Weights): { prob: number; vel: number } {
    let prob = 0;
    let pv = 0;
    for (const [id, weight] of Object.entries(w)) {
      const ticks = this.anchors.get(id)?.lanes[lane];
      if (!ticks) continue;
      const k: Octave = octaveOf(this.written(id), this.felt);
      const tick = Math.min(CYCLE_TICKS - 1, step * stepTicks(k));
      const hit = ticks[k + 1][tick];
      prob += weight * hit.prob;
      pv += weight * hit.prob * hit.vel;
    }
    return { prob, vel: prob > 0 ? pv / prob : 0 };
  }

  /** The blend's planned path from now on, for the timeline: weights, energy and tunnel at future times. */
  planAhead(seconds: number, count: number): { t: number; weights: Weights; energy: number; soundscape: number; dip: number }[] {
    const out = [];
    const now = this.now();
    for (let i = 0; i <= count; i += 1) {
      const t = now + (seconds * i) / count;
      const prog = crossfadeProgress(this.fadeStart, t, this.fadeSeconds);
      const w = this.weightsAt(prog);
      const tunnel = this.depth * tunnelShape(prog);
      const base = Math.min(1, this.soundscapeTarget + this.flowS);
      out.push({ t, weights: w, energy: centroid(w, this.places).energy, soundscape: Math.min(1, base + (1 - base) * 0.75 * tunnel), dip: tunnel });
    }
    return out;
  }

  /** Live tuning on top of whatever is playing; cleared by the next mood or genre. */
  patch(patch: Partial<Params>): void {
    this.overrides = { ...this.overrides, ...patch };
  }

  snapshot(): Snapshot {
    return this.last;
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx && this.volumeNode) this.volumeNode.gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.05);
  }

  async play(): Promise<void> {
    if (!this.ctx) this.init();
    const ctx = this.ctx!;
    await ctx.resume();
    this.running = true;
    // Fade in from silence so starting never clicks.
    this.volumeNode!.gain.cancelScheduledValues(ctx.currentTime);
    this.volumeNode!.gain.setValueAtTime(0.0001, ctx.currentTime);
    this.volumeNode!.gain.setTargetAtTime(this.volume * this.volume, ctx.currentTime, 0.6);
    if (this.nextTickTime < ctx.currentTime) this.nextTickTime = ctx.currentTime + 0.08;
    if (this.stopTimer === null && this.options.timers !== false) {
      this.stopTimer = startTimer(this.pump);
      document.addEventListener('visibilitychange', this.pump);
    }
    this.pump();
  }

  pause(): void {
    this.running = false;
    if (this.stopTimer !== null) {
      this.stopTimer();
      this.stopTimer = null;
      document.removeEventListener('visibilitychange', this.pump);
    }
    const ctx = this.ctx;
    if (ctx && ctx.state === 'running' && this.volumeNode) {
      this.volumeNode.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.12);
      if (this.ownsContext) window.setTimeout(() => { if (!this.running) void ctx.suspend().catch(() => undefined); }, 700);
    }
  }

  setSeed(seed: number): void {
    this.seed = Math.max(1, Math.floor(seed));
    this.rand = mulberry32(this.seed);
    this.ranks = makeRanks(this.seed);
  }

  /** ozo fork: the master analyser (after the compressor) and the context, for Holo's signal and the sample layer. */
  get analyserNode(): AnalyserNode | null { return this.analyser; }
  get audioContext(): AudioContext | null { return this.ctx; }
  /** ozo fork: where other engines' parts join the mix (before the master filter, echo and reverb). */
  get inputNode(): AudioNode | null { return this.bus; }
  /** ozo fork: after the master filter and sends, before the compressor and analyser (a tune over the ducked mix). */
  get postNode(): AudioNode | null { return this.volumeNode; }
  /** ozo fork: duck everything on the bus to `level` (0..1) from `at`, with a glide of about `seconds`. */
  duck(level: number, at: number, seconds = 0.3): void {
    const g = this.duckNode?.gain;
    if (!g || !this.ctx) return;
    const t = Math.max(at, this.ctx.currentTime);
    g.cancelScheduledValues(t);
    g.setTargetAtTime(Math.max(0, Math.min(1, level)), t, Math.max(0.01, seconds / 3));
  }
  /** ozo fork: the bar count and the sounding chord, for the voices layer's state. */
  get barNumber(): number { return this.barCount; }
  get isPlaying(): boolean { return this.running; }

  getFrame(now = performance.now()): AudioFrame {
    if (!this.running || !this.analyser) return silenceFrame(this.frame, now / 1000);
    this.analyser.getByteFrequencyData(this.frequencyData);
    this.analyser.getFloatTimeDomainData(this.timeData);
    computeSpectrum(this.frequencyData, this.scratch);
    smoothSpectrum(this.frame.spectrum, this.scratch, 0.48);
    downsampleWaveform(this.timeData, this.frame.waveform);
    this.frame.time = now / 1000;
    this.frame.level = computeLevel(this.timeData);
    this.frame.peak = computePeak(this.timeData);
    this.frame.bands = computeBands(this.frame.spectrum);
    const result = detectBeat(this.beatState, this.frame.bands.bass, now);
    this.beatState = result.state;
    this.frame.beat = result.beat;
    return this.frame;
  }

  dispose(): void {
    this.pause();
    if (this.ctx && this.ownsContext) void this.ctx.close().catch(() => undefined);
    else if (this.ctx) {
      // a borrowed context stays open for its host: stop and unplug only what this engine made
      if (this.ctx.onstatechange) this.ctx.onstatechange = null;
      for (const n of this.owned) { try { const src = n as Partial<AudioScheduledSourceNode>; if (typeof src.stop === 'function') src.stop(); } catch { /* not started */ } try { n.disconnect(); } catch { /* gone */ } }
    }
    this.owned = [];
    this.ctx = null;
    this.analyser = null;
  }

  private init(): void {
    const ctx = this.options.context ? this.options.context() : new AudioContext({ latencyHint: 'playback' });
    this.ctx = ctx; this.ownsContext = !this.options.context;
    // The OS or browser can suspend or interrupt the context (device change, Safari); resume while we mean to play.
    ctx.onstatechange = () => {
      if (this.running && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => undefined);
    };
    // Anchor the current fade to the audio clock.
    this.fadeStart = ctx.currentTime;
    this.fadeSeconds = 0;

    const bus = ctx.createGain();
    const drumBus = ctx.createGain();
    drumBus.connect(bus);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const dry = ctx.createGain();
    const volumeNode = ctx.createGain();
    volumeNode.gain.value = 0.0001;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -22;
    comp.ratio.value = 2.5;
    comp.knee.value = 24;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.72;
    analyser.minDecibels = -92;
    analyser.maxDecibels = -20;

    const echo = ctx.createDelay(4);
    const echoFb = ctx.createGain();
    echoFb.gain.value = 0.32;
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = 'lowpass';
    echoTone.frequency.value = 2400;
    const echoSend = ctx.createGain();
    const reverb = ctx.createConvolver();
    reverb.buffer = makeImpulse(ctx, 3.2);
    const reverbSend = ctx.createGain();

    const duckNode = ctx.createGain();
    const stage = this.options.insert?.(ctx) ?? null;
    if (stage) { bus.connect(duckNode).connect(stage.input); stage.output.connect(filter); }
    else bus.connect(duckNode).connect(filter);
    filter.connect(dry).connect(volumeNode);
    filter.connect(echoSend).connect(echo);
    echo.connect(echoTone).connect(echoFb).connect(echo);
    echoTone.connect(volumeNode);
    filter.connect(reverbSend).connect(reverb).connect(volumeNode);
    volumeNode.connect(comp).connect(analyser).connect(ctx.destination);
    this.owned.push(volumeNode, comp, analyser);

    this.noise = makeNoise(ctx, 2, 0.6);
    const bed = ctx.createBufferSource();
    bed.buffer = makeNoise(ctx, 4, 0.92); // darker, brown-ish bed for masking
    bed.loop = true;
    const bedFilter = ctx.createBiquadFilter();
    bedFilter.type = 'lowpass';
    bedFilter.frequency.value = 900;
    bedFilter.Q.value = 0.4;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0;
    bed.connect(bedFilter).connect(noiseGain).connect(bus);
    bed.start();
    this.owned.push(bed);

    // One persistent mono bass: sine, saw, and a detuned saw for Reese, into a resonant lowpass and a VCA.
    const bassFilter = ctx.createBiquadFilter();
    bassFilter.type = 'lowpass';
    bassFilter.frequency.value = 300;
    const bassAmp = ctx.createGain();
    bassAmp.gain.value = 0;
    bassFilter.connect(bassAmp).connect(bus);
    const waves: OscillatorType[] = ['sine', 'sawtooth', 'sawtooth'];
    this.bassOsc = waves.map((type, i) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = 110;
      if (i === 2) osc.detune.value = 15;
      const mix = ctx.createGain();
      mix.gain.value = i === 0 ? 1 : 0;
      osc.connect(mix).connect(bassFilter);
      osc.start(); this.owned.push(osc);
      this.bassMix.push(mix);
      return osc;
    });

    Object.assign(this, { duckNode, bus, drumBus, filter, volumeNode, analyser, echo, echoFb, echoSend, reverbSend, noiseGain, bedFilter, bassFilter, bassAmp });
    this.frequencyData = new Uint8Array(analyser.frequencyBinCount);
    this.timeData = new Float32Array(analyser.fftSize);
    this.beatState = createBeatState(performance.now());
    this.applyBinaural();
  }

  private pump = (): void => this.pumpNow();

  /**
   * Schedule every tick up to the lookahead horizon. Never lets one bad tick
   * stop the music: a tick that throws is logged and skipped. After a stall
   * (a frozen tab, a sleeping laptop) it skips ahead instead of bursting.
   */
  pumpNow(): void {
    const ctx = this.ctx;
    if (!ctx || !this.running) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    const now = ctx.currentTime;
    if (this.nextTickTime < now - 0.5) this.nextTickTime = now + 0.05;
    const hidden = typeof document !== 'undefined' && document.hidden;
    const horizon = now + (hidden ? LOOKAHEAD_HIDDEN : LOOKAHEAD);
    while (this.nextTickTime < horizon) {
      let dt = this.lastTickSeconds;
      try {
        dt = this.scheduleTick(this.nextTickTime);
      } catch (err) {
        this.failures += 1;
        if (this.failures <= 20 || this.failures % 1000 === 0) console.error('[sterope] tick failed, skipped', err);
      }
      if (!(dt > 0.002 && dt < 1)) dt = 0.06;
      this.nextTickTime += dt;
      this.tick = (this.tick + 1) % CYCLE_TICKS;
    }
    // ozo fork: the voices layer schedules on the same horizon (queued note-offs, chip ticks).
    try { this.options.melodic?.pump?.(now, horizon); } catch (err) { console.error('[sterope] voices pump failed', err); }
  }

  /** Audio time of the next tick to schedule (for tests and the timeline). */
  tickTime(): number {
    return this.nextTickTime;
  }

  /** Weights as they stand at blend progress t, with lane groups moving at different times. */
  private weightsAt(t: number): Weights {
    return mixWeights(this.from, this.to, smoothstep(t));
  }

  private written(id: string): number {
    return this.overrides.tempo ?? this.anchors.get(id)!.anchor.params.tempo;
  }

  /** Plan and schedule one 32nd tick; returns its length in seconds. */
  private scheduleTick(time: number): number {
    const t = this.progress();
    const w = this.weightsAt(t);
    const tunnel = this.depth * tunnelShape(t);

    // Soundscape: the user's S, glided (about 6 s, whatever the tempo), plus the hub bow for distant blends.
    // Flow adds its own soundscape (calm is more soundscape); the ~100-minute cycle adds a little in its trough.
    const trough = this.ultradianStart === null ? 0 : 1 - ultradian((time - this.ultradianStart) / 60);
    const sTarget = Math.min(1, this.soundscapeTarget + this.flowS + 0.2 * trough);
    this.soundscapeNow += (sTarget - this.soundscapeNow) * (1 - Math.exp(-this.lastTickSeconds / 6));
    // Key changes that jump (mediant, semitone, mode jump) hide under their own short dip around the bar line.
    const keyDip = this.dipWidth > 0 ? tunnelShape((time - this.dipCentre + this.dipWidth) / (2 * this.dipWidth)) : 0;
    const blendTunnel = tunnel;
    const dip = Math.max(tunnel, 0.6 * keyDip);
    const s = Math.min(1, this.soundscapeNow + (1 - this.soundscapeNow) * 0.75 * blendTunnel);

    let p = mixParams(Object.entries(w).map(([id, weight]) => ({ weight, params: this.anchors.get(id)!.anchor.params })));
    p = { ...p, ...this.overrides };
    p = applySoundscape(p, s);
    // ozo fork: the listener's tilt (moods and dials), glided.
    const tl = this.glideTilt(time);
    p = {
      ...p,
      cutoff: Math.min(8000, Math.max(200, p.cutoff * tl.cutoff)),
      density: Math.min(1, p.density * tl.density),
      space: Math.min(1, Math.max(0, p.space + tl.space)),
      feedback: Math.min(0.6, Math.max(0, p.feedback + 0.3 * tl.space)),
      resonance: Math.min(0.9, Math.max(0.1, p.resonance + tl.resonance)),
      bassEnv: Math.min(3000, p.bassEnv * tl.bassEnv),
      noise: Math.min(1, p.noise * tl.noise),
      crackle: Math.min(1, Math.max(0, p.crackle + tl.crackle)),
      pad: Math.min(1, p.pad * tl.pad),
    };
    let tempoScale = 1 - 0.05 * trough;
    if (this.tintByTime) {
      const d = new Date();
      const tint = timeOfDayTint(d.getHours() + d.getMinutes() / 60);
      p = applyTint(p, tint);
      p.brightness *= 1 - 0.3 * tint.warmth;
      tempoScale *= tint.tempoScale;
    }
    // The tunnel: the master lowpass dips and the space opens while discrete things change.
    p.cutoff = Math.min(p.cutoff, lerp(p.cutoff, 900, dip));
    p.space = Math.min(1, p.space + 0.2 * dip);

    // Clock: circular tempo mean near the current felt tempo, slew-limited; fold only at the cycle start.
    if (this.tick === 0) this.felt = fold(this.felt);
    const target = feltTarget(Object.entries(w).map(([id, weight]) => ({ weight, tempo: this.written(id) * tempoScale })), this.felt);
    this.felt = slew(this.felt, target, 0.004);
    const tickSeconds = 60 / this.felt / TICKS_PER_BEAT;
    this.lastTickSeconds = tickSeconds;

    // Leader grid: bars and steps at the leader's written tempo.
    const k = octaveOf(this.written(this.leader) * tempoScale, this.felt);
    const st = stepTicks(k);
    const barTicks = 16 * st;
    if (this.tick % barTicks === 0) this.onBar(w, t, blendTunnel, time, barTicks * tickSeconds);
    const onStep = this.tick % st === 0;
    const stepIndex = Math.floor(this.tick / st) % 16;
    const stepSeconds = st * tickSeconds;
    const swing = onStep && stepIndex % 2 === 1 ? p.swing * stepSeconds : 0;
    const slip = () => (s > 0.05 ? Math.random() * s * 0.5 * stepSeconds : 0);
    const at = time + swing;

    if (this.tick % 2 === 0) this.setMix(at, p, stepSeconds, s);
    if (this.tick % 16 === 0 && this.binNodes && this.binaural.band === 'follow') this.applyBinaural(centroid(w, this.places).energy);
    this.drums(at, t, p, s, slip, stepIndex);
    if (onStep) this.melodic(at, p, s, stepIndex, stepSeconds, slip);
    if (p.crackle > 0.01 && Math.random() < p.crackle * 0.12) this.crackle(time + Math.random() * tickSeconds, p.crackle);
    if (s > 0.5 && Math.random() < (s - 0.5) * 0.02 && this.parts.chime) this.chime(time + Math.random() * tickSeconds);

    this.last = {
      time, leader: this.leader, mode: this.key.mode, key: this.key, keyName: keyName(this.key), chord: this.chord.name,
      next: this.plan.length ? this.plan[this.plan.length - 1].key : null, bar: this.barCount, events: this.barEvents,
      energy: centroid(w, this.places).energy, felt: this.felt, played: this.felt * 2 ** k, progress: t,
      tunnel: dip, soundscape: s, weights: w, params: p,
    };
    return tickSeconds;
  }

  private language(id = this.leader): HarmonyLanguage {
    return this.anchors.get(id)!.anchor.harmony ?? DEFAULT_LANGUAGE;
  }

  /**
   * Bar line: the only place discrete choices change. The leader, then the
   * key: where it should be heading (home tonic or a wander key, the locked
   * mode or the leader's), a plan in the current style, and one step of it
   * every few bars. The bar before a step sounds its pivot or dominant; a step
   * that jumps gets a short filter dip. Inside a blend's tunnel steps come
   * every bar so the mode lands while the filter is down.
   */
  private onBar(w: Weights, _t: number, tunnel: number, time: number, barSeconds: number): void {
    const events: Snapshot['events'] = [];
    const next = leaderOf(w, this.leader) ?? this.leader;
    if (next !== this.leader) {
      this.leader = next;
      this.lastBass = null;
      events.push('leader');
    }
    this.leaderBars += 1;
    this.barCount += 1;
    this.hitHistory = [...this.hitHistory.slice(-(HISTORY_BARS - 1)), this.barHits];
    this.barHits = VIEW_LANES.map(() => new Array(16).fill(0));
    this.dropPcs = [];
    this.prep = null;
    if (this.dipWidth > 0 && time > this.dipCentre + this.dipWidth) this.dipWidth = 0;

    const style = this.currentStyle();
    const target = this.desiredKey();
    if (!this.planTarget || !sameKey(this.planTarget, target)) {
      this.plan = planModulation(style, this.key, target);
      this.planTarget = target;
      this.sinceStep = 0;
    }

    // Wander (classical, cinematic): every 8 bars, maybe visit a closely related key, then come home.
    if (this.barCount % 8 === 0 && this.plan.length === 0 && this.modeLock === null && this.barCount >= this.wanderHold) {
      let wander = 0;
      for (const [id, v] of Object.entries(w)) wander += v * this.language(id).wander;
      if (this.wanderKey) { if (this.rand() < 0.6) this.wanderKey = null; }
      else if (this.rand() < wander * 0.5) {
        const keys = relatedKeys({ tonic: this.homeTonic, mode: this.key.mode });
        this.wanderKey = keys[Math.floor(this.rand() * keys.length)];
      }
    }

    if (this.plan.length) {
      const head = this.plan[0];
      const inTunnel = tunnel > 0.2;
      const needsPrep = head.dip || head.dominant !== undefined;
      const every = inTunnel ? 1 : Math.max(this.stepEvery, needsPrep ? 2 : 1, style === 'functional' ? 3 : 1);
      this.sinceStep += 1;
      if (this.sinceStep >= every) {
        const prev = this.key;
        this.key = head.key;
        this.plan = this.plan.slice(1);
        this.dropPcs = head.changed;
        this.sinceStep = 0;
        events.push(prev.tonic !== head.key.tonic ? 'key' : 'mode');
      } else if (!inTunnel && this.sinceStep === every - 1) {
        // The bar before the switch: the new key's dominant (or the pivot), and the dip starts to fall.
        this.prep = head.dominant ?? head.pivot ?? null;
        if (head.dip) { this.dipCentre = time + barSeconds; this.dipWidth = barSeconds; }
      } else if (!inTunnel && this.sinceStep === every - 2 && head.pivot) {
        this.prep = head.pivot;
      }
    }
    this.mode = this.key.mode;
    // ozo fork: an external chord (the harmony lane) wins; a lane that fails leaves the engine's own progression.
    const before = this.chord;
    let ext: ExternalChord | null = null;
    try { ext = this.options.harmony?.chordAt(this.barCount) ?? null; } catch { ext = null; }
    this.external = Boolean(ext && ext.pcs.length >= 2);
    this.chord = this.external ? { root: pc(ext!.root), pcs: ext!.pcs.map(pc), name: ext!.name } : (this.prep ?? this.progressionChord());
    if (this.options.onChord && (before.name !== this.chord.name || before.root !== this.chord.root || this.barCount === 1)) {
      try { this.options.onChord(this.chord, this.barCount, time); } catch { /* a listener never stops the music */ }
    }
    this.barEvents = events;
    const mv = this.options.melodic;
    if (mv?.bar) {
      try {
        mv.bar({ bar: this.barCount, time, barSeconds, tempo: this.felt * 2 ** octaveOf(this.written(this.leader), this.felt), root: this.chord.root, pcs: [...this.chord.pcs],
          chord: this.chord.name, tonic: this.key.tonic, mode: this.key.mode, energy: this.last.energy, leader: this.leader });
      } catch (err) { console.error('[sterope] voices bar failed', err); }
    }
    if (events.length) {
      const now = this.getState();
      for (const fn of this.listeners) fn(now);
    }
  }

  /** The leader's progression (picked by seed), one chord per `chordBars`, in the sounding key. */
  private progressionChord(): Chord {
    const lang = this.language();
    const prog = lang.progressions[this.seed % lang.progressions.length];
    const bars = Math.max(1, Math.round(this.last.params.chordBars));
    const token = prog[Math.floor((this.leaderBars - 1) / bars) % prog.length];
    try { return parseChord(token, this.key); } catch { return parseChord('1', this.key); }
  }

  /** MIDI of the tonic in the bass register, E2..D#3. */
  private tonicMidi(): number {
    return 40 + pc(this.key.tonic - 4);
  }

  /** Scale index of the current chord's root, or -1 for a chromatic (borrowed, mediant) chord. */
  private chordIndex(): number {
    // ozo fork: an external chord is always voiced from its own tones, so bass and plucks never clash with it.
    if (this.external) return -1;
    return MODES[this.key.mode].map((i) => pc(this.key.tonic + i)).indexOf(this.chord.root);
  }

  /** A note of the current chord, counted in scale steps from its root (0 root, 2 third, 4 fifth, 7 octave). */
  private chordNote(base: number, degree: number): number {
    const idx = this.chordIndex();
    if (idx >= 0) return scaleNote(this.key.mode, base, idx + degree);
    const c = this.chord.pcs;
    const octave = Math.floor(degree / 7);
    const d = ((degree % 7) + 7) % 7;
    const p = d === 2 ? c[1] : d === 4 ? c[2] : d === 6 ? (c[3] ?? c[2]) : c[0];
    return base + pc(p - this.key.tonic) + 12 * octave;
  }

  private applyBinaural(energy = this.last.energy): void {
    const ctx = this.ctx;
    if (!ctx || !this.volumeNode) return;
    const b = this.binaural;
    if (!b.on) {
      if (this.binNodes) {
        const nodes = this.binNodes;
        nodes.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
        for (const o of nodes.osc) o.stop(ctx.currentTime + 2);
        this.binNodes = null;
      }
      return;
    }
    if (!this.binNodes) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.volumeNode);
      const osc = [-1, 1].map((side) => {
        const o = ctx.createOscillator();
        o.type = 'sine';
        const pan = ctx.createStereoPanner();
        pan.pan.value = side;
        o.connect(pan).connect(gain);
        o.start();
        return o;
      });
      this.binNodes = { osc, gain };
    }
    const { left, right } = binauralPair(b.carrier, resolveBeat(b, energy));
    const t = ctx.currentTime;
    this.binNodes.osc[0].frequency.setTargetAtTime(left, t, 0.5);
    this.binNodes.osc[1].frequency.setTargetAtTime(right, t, 0.5);
    // Quiet by design: full level is about -26 dBFS per ear before the master volume.
    this.binNodes.gain.gain.setTargetAtTime(Math.min(1, b.level) * 0.05, t, 0.8);
  }

  private setMix(time: number, p: Params, stepSeconds: number, s: number): void {
    const glide = 0.25;
    this.filter!.frequency.setTargetAtTime(p.cutoff, time, glide);
    this.filter!.Q.setTargetAtTime(p.resonance, time, glide);
    this.echo!.delayTime.setTargetAtTime(Math.min(3.9, stepSeconds * p.delay), time, 0.5);
    this.echoFb!.gain.setTargetAtTime(Math.min(0.6, p.feedback), time, glide);
    this.echoSend!.gain.setTargetAtTime(p.space * 0.45, time, glide);
    this.reverbSend!.gain.setTargetAtTime(p.space * 0.7, time, glide);
    this.noiseGain!.gain.setTargetAtTime(p.noise * 0.06, time, 0.6);
    this.bedFilter!.frequency.setTargetAtTime(lerp(900, 520, s), time, 1);
    this.drumBus!.gain.setTargetAtTime(p.drums, time, glide);
    const saw = Math.min(1, p.bassSaw);
    this.bassMix[0].gain.setTargetAtTime(1 - 0.7 * saw, time, glide);
    this.bassMix[1].gain.setTargetAtTime(0.5 * saw, time, glide);
    this.bassMix[2].gain.setTargetAtTime(0.5 * Math.min(1, p.bassReese), time, glide);
    this.bassFilter!.Q.setTargetAtTime(Math.min(14, p.bassQ), time, glide);
  }

  /** Each lane's probability at this tick is the weighted mean over anchors; a hit fires when its fixed rank is below it. */
  private drums(time: number, t: number, p: Params, s: number, slip: () => number, stepIndex: number): void {
    // Hats and perc move first, the backbeat next, the kick last: the pulse you feel changes last.
    const early = this.weightsAt(Math.min(1, t * 1.5));
    const mid = this.weightsAt(t);
    const late = this.weightsAt(Math.max(0, (t - 0.33) * 1.5));
    for (const lane of LANES) {
      const w = lane === 'kick' ? late : lane === 'snare' || lane === 'clap' || lane === 'stab' ? mid : early;
      let prob = 0;
      let pv = 0;
      for (const [id, weight] of Object.entries(w)) {
        const prepared = this.anchors.get(id)!;
        const ticks = prepared.lanes[lane];
        if (!ticks) continue;
        const k: Octave = octaveOf(this.written(id), this.felt);
        const hit = ticks[k + 1][this.tick];
        prob += weight * hit.prob;
        pv += weight * hit.prob * hit.vel;
      }
      if (prob <= 0) continue;
      const vel = pv / prob;
      prob *= laneFactor(lane, s);
      if (lane !== 'kick') prob *= this.tiltNow.lanes;
      if (this.ranks[lane][this.tick] >= prob) continue;
      // A hit that is only just appearing enters as a ghost note.
      const v = vel * (0.35 + 0.65 * Math.min(1, prob / 0.7));
      const at = time + slip();
      const row = VIEW_LANES.indexOf(lane);
      if (row >= 0) this.barHits[row][stepIndex] = Math.max(this.barHits[row][stepIndex], v);
      if (!laneAllowed(this.parts, lane)) continue; // ozo fork: a part switched off plays nothing
      if (lane === 'stab') { if (p.stab > 0.01) this.stab(at, p, v); continue; }
      // ozo fork: the sample layer first, the synth voice as the fallback. A layer that throws is the synth's turn too.
      let played = false;
      const voices = this.options.voices;
      if (voices) { try { played = voices.trigger(lane, at, v, this.ctx!, this.drumBus!); } catch { played = false; } }
      if (!played) this.drum(lane, at, v);
    }
  }

  private melodic(time: number, p: Params, s: number, stepIndex: number, stepSeconds: number, slip: () => number): void {
    const mode = this.key.mode;
    const root = this.tonicMidi();

    const mv = this.options.melodic;
    const vel = (accent = 1) => Math.min(1, (0.45 + 0.5 * this.last.energy) * accent);
    if (mv?.step) {
      try { mv.step({ time, step: stepIndex, stepSeconds, root: this.chord.root, pcs: [...this.chord.pcs], tonic: this.key.tonic, energy: this.last.energy, density: p.density }); }
      catch (err) { console.error('[sterope] voices step failed', err); }
    }
    if (stepIndex === 0 && p.pad > 0.01) {
      // Voice-led: each chord moves the fewest semitones from the last. The bar a key step lands, the changed note sits out.
      this.padVoices = voiceLead(this.padVoices, this.chord.pcs, PAD_LOW, PAD_HIGH);
      const kept = this.padVoices.filter((n) => !this.dropPcs.includes(pc(n)));
      const notes = kept.length >= 2 ? kept : this.padVoices;
      if (mv?.pad && mv.owns('pad', time)) mv.pad({ time, notes, vel: vel(), duration: stepSeconds * 16, level: p.pad, stab: false });
      else this.pad(time, notes, p.pad * 0.05, stepSeconds * 16, s);
    }

    // Plucks: a seeded motif that repeats every two bars; with soundscape it loosens into a pentatonic field.
    if (p.pluck > 0.01 && (stepIndex % 2 === 0 || p.density > 0.5)) {
      const fresh = this.rand() < s;
      const r1 = fresh ? this.rand() : hash(this.seed, this.leaderBars % 2, stepIndex);
      const r2 = fresh ? this.rand() : hash(this.seed + 1, this.leaderBars % 2, stepIndex);
      const chance = stepIndex % 2 === 0 ? p.density : (p.density - 0.5) * 0.8;
      if (r1 < chance) {
        const reach = 2 + Math.round(p.brightness * 7);
        const octave = p.brightness > 0.6 && r2 > 0.85 ? 12 : 0;
        let note: number;
        if (s > 0.5 && !this.external) {
          const field = fieldDegrees(mode);
          note = scaleNote(mode, root + 24 + octave, field[Math.floor(r2 * field.length)] + (r2 > 0.6 ? modeLength(mode) : 0));
        } else if (this.chordIndex() >= 0) {
          note = this.chordNote(root + 24 + octave, Math.floor(r2 * reach));
        } else {
          // A chromatic chord: arpeggiate its own tones so nothing clashes.
          note = this.chordNote(root + 24 + octave, [0, 2, 4, 7][Math.floor(r2 * 4)]);
        }
        const at = time + slip();
        if (!this.parts.pluck) { /* ozo fork: plucks off */ }
        else if (mv?.lead && mv.owns('lead', at)) mv.lead({ time: at, note, vel: vel(r2 > 0.7 ? 1.15 : 1), duration: Math.max(stepSeconds, (0.5 + (1 - p.brightness) * 0.7) * (1 + 3 * s) * 0.5), level: p.pluck });
        else this.pluck(at, midiToHz(note), p.pluck * 0.07, p.brightness, p.fm, s);
      }
    }

    this.bassStep(time, p, stepIndex);
  }

  /** The mono bass follows the leader's line: notes retrigger the filter envelope, slides glide, rests release. */
  private bassStep(time: number, p: Params, stepIndex: number): void {
    const slot = this.anchors.get(this.leader)!.bass[stepIndex];
    const amp = this.bassAmp!.gain;
    const cut = this.bassFilter!.frequency;
    if (slot === 'hold') return;
    const prev = this.lastBass;
    this.lastBass = slot;
    // ozo fork: another engine plays the bass; the built-in one stays down (its VCA glides shut, no click).
    const mv = this.options.melodic;
    if (mv?.bass && mv.owns('bass', time)) {
      amp.cancelScheduledValues(time);
      amp.setTargetAtTime(0, time, 0.03);
      const sliding = prev !== null && prev !== 'hold' && prev.slide;
      const note = slot === null ? null : this.chordNote(this.tonicMidi(), slot.degree) + 12 * slot.octave;
      mv.bass({ time, note, vel: Math.min(1, (0.5 + 0.45 * this.last.energy) * (slot?.accent ? 1.2 : 1)), slide: sliding, glide: p.glide, level: p.bass });
      return;
    }
    if (slot === null) {
      amp.cancelScheduledValues(time);
      amp.setTargetAtTime(0, time, 0.04);
      return;
    }
    const level = Math.min(1, p.bass) * 0.22 * (slot.accent ? 1.25 : 1);
    const hz = midiToHz(this.chordNote(this.tonicMidi(), slot.degree) + 12 * slot.octave);
    const sliding = prev !== null && prev !== 'hold' && prev.slide;
    for (const osc of this.bassOsc) {
      osc.frequency.cancelScheduledValues(time);
      if (sliding) osc.frequency.setTargetAtTime(hz, time, Math.max(0.01, p.glide / 3));
      else osc.frequency.setValueAtTime(hz, time);
    }
    const env = p.bassEnv * (slot.accent ? 1.5 : 1);
    const base = Math.max(60, p.bassCutoff);
    cut.cancelScheduledValues(time);
    if (!sliding) {
      cut.setTargetAtTime(Math.min(8000, base + env), time, 0.003);
      amp.cancelScheduledValues(time);
      amp.setTargetAtTime(level, time, 0.006);
      amp.setTargetAtTime(level * 0.65, time + 0.02, Math.max(0.03, p.bassDecay / 2));
    }
    cut.setTargetAtTime(base, time + 0.006, Math.max(0.02, p.bassDecay / 3));
  }

  private pad(time: number, notes: number[], volume: number, duration: number, s: number): void {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 1100;
    const tail = 1.35 + s * 0.6;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(volume, time + duration * 0.35);
    gain.gain.setValueAtTime(volume, time + duration * 0.7);
    gain.gain.linearRampToValueAtTime(0.0001, time + duration * tail);
    tone.connect(gain).connect(this.bus!);
    for (const note of notes) {
      for (const detune of [-7, 7]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = midiToHz(note);
        osc.detune.value = detune;
        osc.connect(tone);
        osc.start(time);
        osc.stop(time + duration * tail + 0.05);
      }
    }
  }

  /** Triangle pluck that becomes FM "Rhodes" keys with `fm` and a soft, long note with soundscape. */
  private pluck(time: number, frequency: number, volume: number, brightness: number, fm: number, s: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const tone = ctx.createBiquadFilter();
    osc.type = fm > 0.5 ? 'sine' : 'triangle';
    osc.frequency.value = frequency;
    tone.type = 'lowpass';
    tone.frequency.setValueAtTime(900 + brightness * 3200, time);
    tone.frequency.exponentialRampToValueAtTime(500, time + 0.5);
    const decay = (0.5 + (1 - brightness) * 0.7 + fm * 0.6) * (1 + 3 * s);
    const attack = 0.008 + s * s * 0.4;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), time + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + attack + decay);
    osc.connect(tone).connect(gain).connect(this.bus!);
    const end = time + attack + decay + 0.05;
    if (fm > 0.05) {
      // Ratio-3 modulator, index falling from about 2.4 to 0.4 over 180 ms: the tine.
      const mod = ctx.createOscillator();
      const depth = ctx.createGain();
      mod.frequency.value = frequency * 3;
      depth.gain.setValueAtTime(frequency * 2.4 * fm, time);
      depth.gain.exponentialRampToValueAtTime(Math.max(0.01, frequency * 0.4 * fm), time + 0.18);
      mod.connect(depth).connect(osc.frequency);
      mod.start(time);
      mod.stop(end);
    }
    osc.start(time);
    osc.stop(end);
  }

  /** Rootless off-beat chord stab: three saws through a fast-closing lowpass. */
  private stab(time: number, p: Params, vel: number): void {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.Q.value = 2;
    tone.frequency.setValueAtTime(1800 + p.brightness * 2400, time);
    tone.frequency.exponentialRampToValueAtTime(600, time + 0.12);
    const volume = p.stab * 0.05 * vel;
    const mv = this.options.melodic;
    if (mv?.pad && mv.owns('pad', time)) {
      tone.disconnect(); gain.disconnect();
      mv.pad({ time, notes: voiceLead(this.padVoices, this.chord.pcs.slice(1), PAD_LOW + 3, PAD_HIGH + 3), vel: Math.min(1, vel), duration: 0.18, level: p.stab, stab: true });
      return;
    }
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), time + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.35);
    tone.connect(gain).connect(this.bus!);
    // Rootless: the chord's upper tones, voiced near the pad.
    for (const n of voiceLead(this.padVoices, this.chord.pcs.slice(1), PAD_LOW + 3, PAD_HIGH + 3)) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = midiToHz(n);
      osc.connect(tone);
      osc.start(time);
      osc.stop(time + 0.4);
    }
  }

  /** Soundscape chime: a long, quiet bell from the pentatonic field, off the grid. */
  private chime(time: number): void {
    const field = fieldDegrees(this.key.mode);
    const degree = field[Math.floor(Math.random() * field.length)];
    this.pluck(time, midiToHz(scaleNote(this.key.mode, this.tonicMidi() + 36, degree)), 0.03, 0.4, 0, 1);
  }

  private crackle(time: number, amount: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.004 + Math.random() * 0.02 * amount, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.004);
    src.connect(gain).connect(this.bus!);
    src.start(time, Math.random() * 1.5);
    src.stop(time + 0.006);
  }

  private drum(lane: LaneName, time: number, vel: number): void {
    switch (lane) {
      case 'kick': return this.kick(time, 0.45 * vel);
      case 'snare': this.noiseHit(time, 0.05 * vel, 'bandpass', 1800, 0.9, 0.14); return this.tone(time, 190, 0.05 * vel, 0.08);
      case 'clap': for (const dt of [0, 0.011, 0.022]) this.noiseHit(time + dt, 0.045 * vel, 'bandpass', 1200, 1.2, dt === 0.022 ? 0.13 : 0.012); return;
      case 'hat': this.chokeOpenHat(time); this.noiseHit(time, 0.022 * vel, 'bandpass', 6800, 0.8, 0.045); return;
      case 'openHat': this.openHatGain = this.noiseHit(time, 0.016 * vel, 'bandpass', 6400, 0.8, 0.24); return;
      case 'rim': return this.tone(time, 1650, 0.03 * vel, 0.03);
      case 'shaker': return void this.noiseHit(time, 0.012 * vel, 'bandpass', 5200, 1.4, 0.06);
      default: return;
    }
  }

  /** A closed hat cuts the open hat short, as on a real kit. */
  private chokeOpenHat(time: number): void {
    const g = this.openHatGain;
    if (!g) return;
    g.gain.cancelScheduledValues(time);
    g.gain.setTargetAtTime(0.0001, time, 0.01);
    this.openHatGain = null;
  }

  /** Soft, round kick: a felt heartbeat rather than a drum. */
  private kick(time: number, volume: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, time);
    osc.frequency.exponentialRampToValueAtTime(48, time + 0.12);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.3);
    osc.connect(gain).connect(this.drumBus!);
    osc.start(time);
    osc.stop(time + 0.32);
  }

  private tone(time: number, frequency: number, volume: number, decay: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(frequency, time);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + decay);
    osc.connect(gain).connect(this.drumBus!);
    osc.start(time);
    osc.stop(time + decay + 0.02);
  }

  private noiseHit(time: number, volume: number, type: BiquadFilterType, frequency: number, q: number, decay: number): GainNode {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), time + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + decay);
    src.connect(filter).connect(gain).connect(this.drumBus!);
    src.start(time, Math.random() * 1.5);
    src.stop(time + decay + 0.02);
    return gain;
  }
}

function modeLength(mode: ModeName): number {
  return mode === 'pentatonic' || mode === 'minorPentatonic' ? 5 : 7;
}
