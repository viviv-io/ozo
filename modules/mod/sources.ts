// cevec sources: the things that can drive a cable today. Each is a CvSource (cv.ts) read at control rate; slewed ones
// glide between readings so a 30-a-second update never steps a target.
//
//   lfoSource       a cosoc LFO (lfo.ts), global or one voice
//   motionSource    welew's motion bus ('ozo-motion'): scene, colour, shape, intensity, punch, transition (0..1)
//   nobonSource     a nobon knob as CV out (its modulated value, from the kerek node's 'values' replies)
//   envelopeSource  an ADSR (synths/engine/adsr.ts), gated by noteOn/noteOff
//   constSource     a fixed value (a manual offset, a test)
import { adsrLevel, type Adsr } from '../synths/engine/adsr';
import type { CvPort, CvSource } from './cv';
import type { Lfo } from './lfo';

const out = (id: string, label: string, kind: CvPort['kind'] = 'cv', range: CvPort['range'] = 'bipolar'): CvPort =>
  ({ id, label, dir: 'out', kind, rate: 'control', ...(kind === 'cv' ? { range } : {}) });

/** A one-pole glide toward the latest reading, `ms` to about 99% (time from the caller's clock, seconds). */
export class Slew {
  private v: number | null = null;
  private at = 0;
  constructor(public ms = 40) {}
  read(target: number, now: number): number {
    if (this.v === null || this.ms <= 0) { this.v = target; this.at = now; return target; }
    const dt = Math.max(0, now - this.at);
    this.at = now;
    const k = 1 - Math.exp((-5 * dt * 1000) / this.ms);
    this.v += (target - this.v) * k;
    return this.v;
  }
}

/** A cosoc LFO as a source. The caller ticks the LFO (or the bay's clock does, with `tickWith`). */
export function lfoSource(id: string, label: string, lfo: Lfo, voice?: number): CvSource {
  return { id, label, port: out(id, label, 'cv', lfo.spec.polarity === 'unipolar' && lfo.spec.offset >= 0 ? 'unipolar' : 'bipolar'), read: () => lfo.value(voice) };
}

/** What the motion bus carries, per kind, as unipolar CV. */
export type MotionKindName = 'scene' | 'colour' | 'shape' | 'intensity' | 'punch' | 'transition';

/**
 * welew's motion bus as a source: the latest value of one kind (0..1), slewed. `listen` is `onMotion` from
 * modules/kepek/motion.ts (passed in, so this file stays free of globals and testable). Call `dispose` when done.
 */
export function motionSource(
  id: string, kind: MotionKindName,
  listen: (fn: (e: { kind: string; value: number; from: string }) => void, o?: { due?: boolean }) => () => void,
  o: { from?: string; slewMs?: number; label?: string } = {},
): CvSource & { dispose(): void; readonly latest: number } {
  let latest = 0;
  const slew = new Slew(o.slewMs ?? 60);
  const off = listen((e) => { if (e.kind === kind && (!o.from || e.from === o.from) && Number.isFinite(e.value)) latest = Math.min(1, Math.max(0, e.value)); }, { due: true });
  const label = o.label ?? `Motion: ${kind}`;
  return { id, label, port: out(id, label, 'cv', 'unipolar'), read: (now) => slew.read(latest, now), dispose: off, get latest() { return latest; } };
}

/**
 * A nobon knob as CV out: its value (modulation included) from the kerek node's replies, about 30 a second, slewed.
 * `on` is RackNode.on (modules/fx/node.ts).
 */
export function nobonSource(
  id: string, macro: string,
  on: (fn: (m: { t: string; values?: Record<string, number> }) => void) => () => void,
  o: { slewMs?: number; label?: string } = {},
): CvSource & { dispose(): void; readonly latest: number } {
  let latest = 0;
  const slew = new Slew(o.slewMs ?? 40);
  const off = on((m) => { const v = m.t === 'values' ? m.values?.[macro] : undefined; if (v !== undefined && Number.isFinite(v)) latest = v; });
  const label = o.label ?? `nobon: ${macro}`;
  return { id, label, port: out(id, label, 'cv', 'unipolar'), read: (now) => slew.read(latest, now), dispose: off, get latest() { return latest; } };
}

/** An ADSR as a source, 0..1: `noteOn(now)` starts it, `noteOff(now)` releases it; `read(now)` is its level. */
export function envelopeSource(id: string, env: Adsr, label = 'Envelope'): CvSource & { noteOn(now: number): void; noteOff(now: number): void } {
  let t0: number | null = null, rel: number | undefined;
  return {
    id, label, port: out(id, label, 'cv', 'unipolar'),
    noteOn(now) { t0 = now; rel = undefined; },
    noteOff(now) { if (t0 !== null) rel = now - t0; },
    read(now) { return t0 === null ? 0 : adsrLevel(env, Math.max(0, now - t0), rel); },
  };
}

export function constSource(id: string, value: number, label = 'Offset'): CvSource {
  return { id, label, port: out(id, label), read: () => value };
}
