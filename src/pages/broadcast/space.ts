// Space: headphone 3D for the broadcast, off by default. The stream stays plain stereo; HRTF panning makes it sound
// placed around you on headphones. Per layer:
//  - everything below ~120 Hz (bass, kick) is summed to mono and stays centred, on or off the effect;
//  - textures (Generate's mix: pads, hats, beds) go through two HRTF panners that drift slowly around the listener at a
//    small width (an LFO on azimuth);
//  - a finished stereo song only gets a gentle mid/side widening above 120 Hz.
// Generate does not expose its parts as separate outputs yet, so its whole mix above 120 Hz is the "texture" layer.
// True multichannel or Atmos is for native builds later (see modules/broadcast/README.md).

export const CROSSOVER_HZ = 120;
export type SpaceKind = 'song' | 'texture';

/** The few Web Audio calls Space needs (an AudioContext, or a fake one in tests). */
export interface SpaceCtx {
  currentTime: number;
  createGain(): GainNode;
  createBiquadFilter(): BiquadFilterNode;
  createChannelSplitter(n?: number): ChannelSplitterNode;
  createChannelMerger(n?: number): ChannelMergerNode;
  createPanner(): PannerNode;
}

export interface Space {
  readonly input: GainNode;
  readonly output: GainNode;
  set(on: boolean, amount: number): void;
  /** Move the drifting panners (call a few times a second). */
  tick(seconds: number): void;
  readonly panners: PannerNode[];
  readonly kind: SpaceKind;
}

const ramp = (p: AudioParam, v: number, t: number) => { try { p.cancelScheduledValues(t); p.setTargetAtTime(v, t, 0.08); } catch { p.value = v; } };

/** Linkwitz-Riley style crossover: two 2nd-order Butterworth filters in a row. */
function lr(ctx: SpaceCtx, type: 'lowpass' | 'highpass'): [BiquadFilterNode, BiquadFilterNode] {
  const a = ctx.createBiquadFilter(), b = ctx.createBiquadFilter();
  for (const f of [a, b]) { f.type = type; f.frequency.value = CROSSOVER_HZ; f.Q.value = Math.SQRT1_2; }
  a.connect(b);
  return [a, b];
}

/** Azimuth (degrees, 0 ahead, + right) to a position one metre away. */
export const position = (deg: number) => { const r = (deg * Math.PI) / 180; return { x: Math.sin(r), y: 0, z: -Math.cos(r) }; };
/** The two texture panners' angles at time t: ±width, both drifting together by the LFO. */
export function azimuths(t: number, amount: number): [number, number] {
  const width = 18 + 22 * amount, drift = 14 * amount * Math.sin((2 * Math.PI * t) / 47) + 6 * amount * Math.sin((2 * Math.PI * t) / 113);
  return [-width + drift, width + drift];
}

export function buildSpace(ctx: SpaceCtx, kind: SpaceKind): Space {
  const input = ctx.createGain(), output = ctx.createGain();
  const bypass = ctx.createGain(); bypass.gain.value = 1;
  const into = ctx.createGain(); into.gain.value = 0;
  input.connect(bypass).connect(output);
  input.connect(into);
  // low band: mono, centred
  const [lp1, lp2] = lr(ctx, 'lowpass');
  const mono = ctx.createGain();
  mono.channelCount = 1; mono.channelCountMode = 'explicit'; mono.channelInterpretation = 'speakers';
  into.connect(lp1); lp2.connect(mono).connect(output);
  // high band: dry, plus the placed layer
  const [hp1, hp2] = lr(ctx, 'highpass');
  into.connect(hp1);
  const dry = ctx.createGain(), wet = ctx.createGain(); wet.gain.value = 0;
  hp2.connect(dry).connect(output);
  const split = ctx.createChannelSplitter(2);
  hp2.connect(split);
  const panners: PannerNode[] = [];
  const side: GainNode[] = [];
  if (kind === 'texture') {
    for (let ch = 0; ch < 2; ch++) {
      const p = ctx.createPanner();
      p.panningModel = 'HRTF'; p.distanceModel = 'linear'; p.refDistance = 1; p.maxDistance = 10; p.rolloffFactor = 0;
      p.channelCount = 1; p.channelCountMode = 'explicit';
      split.connect(p, ch); p.connect(wet);
      panners.push(p);
    }
  } else {
    // L' = L + k(L-R), R' = R + k(R-L): more side, same mid
    const merge = ctx.createChannelMerger(2);
    const ll = ctx.createGain(), rl = ctx.createGain(), rr = ctx.createGain(), lr2 = ctx.createGain();
    split.connect(ll, 0); split.connect(rl, 1); split.connect(rr, 1); split.connect(lr2, 0);
    ll.connect(merge, 0, 0); rl.connect(merge, 0, 0); rr.connect(merge, 0, 1); lr2.connect(merge, 0, 1);
    merge.connect(wet);
    side.push(ll, rl, rr, lr2);
  }
  wet.connect(output);

  let on = false, amount = 0.5;
  const s: Space = {
    input, output, panners, kind,
    set(o, a) {
      on = o; amount = Math.max(0, Math.min(1, a));
      const t = ctx.currentTime;
      ramp(bypass.gain, on ? 0 : 1, t); ramp(into.gain, on ? 1 : 0, t);
      if (kind === 'texture') { ramp(dry.gain, 1 - 0.55 * amount, t); ramp(wet.gain, 0.65 * amount, t); }
      else {
        const k = 0.18 * amount;
        ramp(dry.gain, 0, t); ramp(wet.gain, 1, t);
        ramp(side[0].gain, 1 + k, t); ramp(side[1].gain, -k, t); ramp(side[2].gain, 1 + k, t); ramp(side[3].gain, -k, t);
      }
      s.tick(t);
    },
    tick(sec) {
      if (!on || !panners.length) return;
      const az = azimuths(sec, amount);
      panners.forEach((p, i) => { const q = position(az[i]); const t = ctx.currentTime; ramp(p.positionX, q.x, t); ramp(p.positionY, q.y, t); ramp(p.positionZ, q.z, t); });
    },
  };
  s.set(false, amount);
  return s;
}

/** Pearson correlation of two channels' samples: 1 mono, 0 unrelated, below 0 out of phase. null for silence. */
export function correlation(l: ArrayLike<number>, r: ArrayLike<number>): number | null {
  const n = Math.min(l.length, r.length);
  let lr2 = 0, ll = 0, rr = 0;
  for (let i = 0; i < n; i++) { lr2 += l[i] * r[i]; ll += l[i] * l[i]; rr += r[i] * r[i]; }
  if (ll < 1e-9 || rr < 1e-9) return null;
  return Math.max(-1, Math.min(1, lr2 / Math.sqrt(ll * rr)));
}
