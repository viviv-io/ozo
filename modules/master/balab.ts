// balab: the demo master chain. Portable: no imports from any app, only Web Audio and its own worklet file, so the
// same files are copied byte-identical into each site that plays a demo (see README.md; balab.sums lists the hashes
// and every copy's test checks them).
//
//   input ─ low cut ─ tilt (low shelf / high shelf) ─ [EQ slot] ─ small-speaker stage ─ balab-master worklet ─ volume ─ output
//                                                                 (high-pass + harmonic bass)  (follower, glue, limiter, soft clip)
//
// The volume comes last and never goes past unity, so turning it up can't clip: the limiter already holds the peaks
// at the ceiling (-1 dBTP) with the volume at full. Without AudioWorklet the chain falls back to native nodes
// (a DynamicsCompressor as a fast limiter and an oversampled soft clip), with no loudness follower.

export type Speaker = 'auto' | 'phone' | 'full';

export interface BalabOptions {
  /** Loudness the follower steers to (LUFS, short-term). -16 for web demos, -14 for ozo fm. */
  target?: number;
  /** Highest true peak (dBTP). Default -1. */
  ceiling?: number;
  /** The source's starting gain into the master (dB): the gain staging, so it starts near the target. */
  trim?: number;
  /** Tilt (dB): positive brightens, negative darkens; the shelves turn at 250 Hz and 4 kHz. Default 0. */
  tilt?: number;
  /** Low cut (Hz) for full-range speakers. Default 25. */
  lowCut?: number;
  /** 'auto' guesses from the device (a phone plays through its own speaker unless the listener says otherwise). */
  speaker?: Speaker;
  /** 0..1, applied on a perceptual curve (gain = v²) after the limiter. Default 0.7. */
  volume?: number;
  /** Where balab.worklet.js is served; default is next to this file (bundlers emit it as an asset). */
  workletUrl?: string | URL;
  /** Glue compressor on (default) or off. */
  glue?: boolean;
  /** Use native nodes only (no worklet). */
  native?: boolean;
}

export interface Meter {
  tp: number; tpWin: number; peak: number; overs: number; clicks: number; m: number; s: number; i: number; seconds: number;
  inPeak?: number; inOvers?: number; gain?: number; pre?: number; gr?: number; grMax?: number; glue?: number; clips?: number; latency?: number;
}

/** Anything with an input and an output (an ozo bus insert, beleb the dynamic EQ, a plain filter). */
export interface Insert { input: AudioNode; output: AudioNode; latency?: number; dispose?(): void }

export interface Balab {
  readonly input: GainNode;
  readonly output: GainNode;
  /** Seconds of delay (the limiter's lookahead). */
  readonly latency: number;
  /** True when the AudioWorklet runs (false: native fallback). */
  readonly worklet: boolean;
  readonly speaker: 'phone' | 'full';
  setVolume(v: number): void;
  /** Volume to 0 over `seconds` (no click). */
  fadeOut(seconds?: number): void;
  /** Volume from 0 to the set volume over `seconds`. */
  fadeIn(seconds?: number): void;
  setTarget(lufs: number): void;
  setTilt(db: number): void;
  setSpeaker(mode: Speaker): void;
  /** Drop an EQ (or any insert) into the slot after the tilt; null takes it out. */
  setEqInsert(ins: Insert | null): void;
  /** Meter reports about 10 times a second (worklet only). Returns a stop function. */
  meter(cb: (m: Meter) => void): () => void;
  resetMeters(): void;
  dispose(): void;
}

/** volume 0..1 to gain on a perceptual curve. */
export const volumeGain = (v: number): number => { const x = Math.max(0, Math.min(1, v)); return x * x; };

const SPEAKER_KEY = 'balab.speaker';

/** A best guess whether sound comes out of a phone's own small speaker. The web can't see the audio route, so a
 *  phone counts as its speaker; the listener's own choice (setSpeaker, saved on this site) wins. */
export function guessSpeaker(): 'phone' | 'full' {
  try {
    const saved = globalThis.localStorage?.getItem(SPEAKER_KEY);
    if (saved === 'phone' || saved === 'full') return saved;
  } catch { /* storage blocked */ }
  const nav = globalThis.navigator as Navigator | undefined;
  if (!nav) return 'full';
  const ua = nav.userAgent || '';
  if (/iPhone|iPod|Android.+Mobile|Mobile.+Firefox/.test(ua)) return 'phone';
  const coarse = globalThis.matchMedia?.('(pointer: coarse)').matches;
  const s = globalThis.screen;
  return coarse && s && Math.min(s.width, s.height) < 500 ? 'phone' : 'full';
}

/** iOS: let the page play with the ringer switch on silent, as a music player does (Safari 16.4+), once the listener
 *  pressed Play. Older iOS keeps the switch's say. */
export function playThroughSilentSwitch(): void {
  const nav = globalThis.navigator as Navigator & { audioSession?: { type: string } };
  try { if (nav?.audioSession && nav.audioSession.type !== 'playback') nav.audioSession.type = 'playback'; } catch { /* not supported */ }
}

function curve(n: number, f: (x: number) => number): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = f((i / (n - 1)) * 2 - 1);
  return c;
}

const loaded = new WeakMap<BaseAudioContext, Promise<boolean>>();
function loadWorklet(ctx: BaseAudioContext, url: string | URL): Promise<boolean> {
  let p = loaded.get(ctx);
  if (!p) { p = ctx.audioWorklet ? ctx.audioWorklet.addModule(String(url)).then(() => true, () => false) : Promise.resolve(false); loaded.set(ctx, p); }
  return p;
}

export async function createBalab(ctx: BaseAudioContext, o: BalabOptions = {}): Promise<Balab> {
  const target = o.target ?? -16, ceiling = o.ceiling ?? -1;
  const url = o.workletUrl ?? new URL('./balab.worklet.js', import.meta.url);
  const useWorklet = !o.native && (await loadWorklet(ctx, url));
  const filt = (type: BiquadFilterType, f: number, q = 0.707, gain = 0) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = gain; return b; };
  const now = () => ctx.currentTime;

  // The trim (gain staging) is the first thing, so every node inside balab already sees the source at its working level.
  const input = ctx.createGain(); input.gain.value = 10 ** ((o.trim ?? 0) / 20);
  const lowCut = filt('highpass', o.lowCut ?? 25, 0.6);
  const low = filt('lowshelf', 250, 0.707, 0), high = filt('highshelf', 4000, 0.707, 0);
  const slotIn = ctx.createGain(), slotOut = ctx.createGain();
  // Small-speaker stage: a second high-pass (moves 20 -> 90 Hz) and harmonic bass: the band under 120 Hz through a
  // gentle saturator, keeping only its harmonics (150 Hz - 1 kHz), so the bass line is heard where a phone can play.
  const spkHp = filt('highpass', 20, 0.707);
  const bassBand = filt('lowpass', 120, 0.707), bassBand2 = filt('lowpass', 120, 0.707);
  const sat = ctx.createWaveShaper(); sat.curve = curve(2049, (x) => 0.6 * Math.tanh(3 * x) + 0.8 * x * x); sat.oversample = '2x';
  const harmHp = filt('highpass', 160, 0.707), harmHp2 = filt('highpass', 160, 0.707), harmLp = filt('lowpass', 1000, 0.707);
  const harm = ctx.createGain(); harm.gain.value = 0;
  const sum = ctx.createGain();
  const vol = ctx.createGain(); vol.gain.value = 0;
  const output = ctx.createGain();

  input.connect(lowCut).connect(low).connect(high).connect(slotIn).connect(slotOut);
  slotOut.connect(spkHp).connect(sum);
  slotOut.connect(bassBand).connect(bassBand2).connect(sat).connect(harmHp).connect(harmHp2).connect(harmLp).connect(harm).connect(sum);

  let node: AudioWorkletNode | null = null;
  let latency = 0;
  const nativeNodes: AudioNode[] = [];
  if (useWorklet) {
    node = new AudioWorkletNode(ctx, 'balab-master', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
      processorOptions: { target, ceiling, trim: 0, glue: o.glue ?? true },
    });
    latency = (Math.round(0.004 * ctx.sampleRate) + 7) / ctx.sampleRate;
    sum.connect(node).connect(vol);
  } else {
    // Native fallback: a fast compressor as limiter, then an oversampled soft clip that tops out at the ceiling.
    // WebKit's and Chromium's compressor add their own makeup gain (0.6 of the reduction at 0 dBFS); undo it.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -9; comp.knee.value = 3; comp.ratio.value = 20; comp.attack.value = 0.001; comp.release.value = 0.12;
    const unMakeup = ctx.createGain(); unMakeup.gain.value = 10 ** ((-0.6 * 9 * (1 - 1 / 20)) / 20);
    const pre = ctx.createGain(); pre.gain.value = 0.5; // the clip curve spans ±2
    const ceil = 10 ** (ceiling / 20), start = ceil * 0.7;
    const clip = ctx.createWaveShaper(); clip.oversample = '4x';
    clip.curve = curve(4097, (x) => { const a = Math.abs(2 * x), y = a <= start ? a : start + (ceil - start) * Math.tanh((a - start) / (ceil - start)); return Math.sign(x) * y; });
    sum.connect(comp).connect(unMakeup).connect(pre).connect(clip).connect(vol);
    nativeNodes.push(comp, unMakeup, pre, clip);
    latency = 0.003;
  }
  vol.connect(output);

  let volume = Math.max(0, Math.min(1, o.volume ?? 0.7));
  let speaker: 'phone' | 'full' = 'full';
  let eq: Insert | null = null;
  const subs = new Set<(m: Meter) => void>();
  if (node) node.port.onmessage = (e: MessageEvent) => { if (e.data?.type === 'meter') for (const cb of subs) cb(e.data as Meter); };

  const applySpeaker = (s: 'phone' | 'full', at = now()) => {
    speaker = s;
    spkHp.frequency.setTargetAtTime(s === 'phone' ? 90 : 20, at, 0.08);
    harm.gain.setTargetAtTime(s === 'phone' ? 0.35 : 0, at, 0.08);
  };
  const resolved = (m: Speaker) => (m === 'auto' ? guessSpeaker() : m);
  // set at once at creation (no ramp from the defaults)
  speaker = resolved(o.speaker ?? 'auto');
  spkHp.frequency.value = speaker === 'phone' ? 90 : 20; harm.gain.value = speaker === 'phone' ? 0.35 : 0;
  const setTilt = (db: number) => { const t = now(); low.gain.setTargetAtTime(-db / 2, t, 0.05); high.gain.setTargetAtTime(db / 2, t, 0.05); };
  low.gain.value = -(o.tilt ?? 0) / 2; high.gain.value = (o.tilt ?? 0) / 2;

  return {
    input, output, latency, worklet: !!node,
    get speaker() { return speaker; },
    setVolume(v) { volume = Math.max(0, Math.min(1, v)); vol.gain.setTargetAtTime(volumeGain(volume), now(), 0.03); },
    fadeIn(seconds = 0.3) { const t = now(); vol.gain.cancelScheduledValues(t); vol.gain.setValueAtTime(vol.gain.value, t); vol.gain.linearRampToValueAtTime(volumeGain(volume), t + seconds); },
    fadeOut(seconds = 0.25) { const t = now(); vol.gain.cancelScheduledValues(t); vol.gain.setValueAtTime(vol.gain.value, t); vol.gain.linearRampToValueAtTime(0, t + seconds); },
    setTarget(lufs) { node?.port.postMessage({ type: 'set', target: lufs }); },
    setTilt,
    setSpeaker(mode) {
      try { if (mode === 'auto') globalThis.localStorage?.removeItem(SPEAKER_KEY); else globalThis.localStorage?.setItem(SPEAKER_KEY, mode); } catch { /* storage blocked */ }
      applySpeaker(resolved(mode));
    },
    setEqInsert(ins) {
      slotIn.disconnect();
      if (eq) { try { eq.output.disconnect(slotOut); } catch { /* gone */ } }
      eq = ins;
      if (ins) { slotIn.connect(ins.input); ins.output.connect(slotOut); } else slotIn.connect(slotOut);
    },
    meter(cb) {
      subs.add(cb); node?.port.postMessage({ type: 'meter', on: true });
      return () => { subs.delete(cb); if (!subs.size) node?.port.postMessage({ type: 'meter', on: false }); };
    },
    resetMeters() { node?.port.postMessage({ type: 'reset' }); },
    dispose() {
      for (const n of [input, lowCut, low, high, slotIn, slotOut, spkHp, bassBand, bassBand2, sat, harmHp, harmHp2, harmLp, harm, sum, vol, output, ...nativeNodes]) n.disconnect();
      if (node) { node.port.onmessage = null; node.disconnect(); }
      subs.clear();
    },
  };
}

/** A pass-through meter at any point of a graph (tests, the pre-master overs check). Needs the worklet. */
export async function createMeter(ctx: BaseAudioContext, cb: (m: Meter) => void, url: string | URL = new URL('./balab.worklet.js', import.meta.url)): Promise<{ node: AudioWorkletNode; reset(): void; dispose(): void } | null> {
  if (!(await loadWorklet(ctx, url))) return null;
  const node = new AudioWorkletNode(ctx, 'balab-meter', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
  node.port.onmessage = (e: MessageEvent) => { if (e.data?.type === 'meter') cb(e.data as Meter); };
  return { node, reset: () => node.port.postMessage({ type: 'reset' }), dispose: () => { node.port.onmessage = null; node.disconnect(); } };
}
