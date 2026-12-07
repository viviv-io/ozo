// The filter meld: wubuw's ladder moving between four characters on its own, never switching hard.
//
// The ladder's slope (6/12/18/24 dB) is a switch in wubuw, so a slope can't glide. The meld runs two wubuw voices
// playing the same acid line: voice X holds the even characters and voice Y the odd ones, and an equal-power
// crossfade blends them. Between two characters the continuous controls (resonance, drive, multidrive, envelope
// depth and decay) glide too. A voice only changes its slope when its gain is at zero (it crossed a character
// point), so no switch is ever heard. `m` is the meld position: 0..4 around the ring (4 wraps to 0).
import type { Sweep } from './compose';

export interface Character {
  id: string;
  label: string;
  /** wubuw filter.slope index: 0 = 6 dB, 1 = 12 dB, 2 = 18 dB, 3 = 24 dB. */
  slope: 0 | 1 | 2 | 3;
  res: number;
  drive: number;
  multi: number;
  /** Filter envelope depth in octaves, and its decay in seconds. */
  env: number;
  decay: number;
}

export const CHARACTERS: readonly Character[] = [
  { id: 'classic', label: 'Classic 24 dB', slope: 3, res: 0.8, drive: 0.45, multi: 0.25, env: 4.2, decay: 0.18 },
  { id: 'squelch', label: 'Squelch', slope: 3, res: 0.93, drive: 0.35, multi: 0.2, env: 5.2, decay: 0.13 },
  { id: 'round', label: 'Round 12 dB', slope: 1, res: 0.62, drive: 0.75, multi: 0.45, env: 3, decay: 0.26 },
  { id: 'bite', label: 'Bite 18 dB', slope: 2, res: 0.74, drive: 0.9, multi: 0.62, env: 3.6, decay: 0.16 },
];
export const RING = CHARACTERS.length;

/** One voice's settings at a meld position. */
export interface VoiceSet { char: Character; gain: number; cutoff: number; res: number; drive: number; multi: number; env: number; decay: number }

const wrap = (m: number) => ((m % RING) + RING) % RING;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The character name at a position: one, or "a → b" while blending. */
export function meldName(m: number): string {
  const p = wrap(m), i = Math.floor(p), f = p - i;
  const a = CHARACTERS[i]!, b = CHARACTERS[(i + 1) % RING]!;
  if (f < 0.12) return a.label;
  if (f > 0.88) return b.label;
  return `${a.label} → ${b.label}`;
}

/**
 * Both voices' settings at meld position `m` and the acid sweep `s` (0..1 each, from the composer). Returns
 * [X, Y]: X carries characters 0 and 2, Y carries 1 and 3. Gains are equal-power (X² + Y² = 1).
 */
export function meldAt(m: number, s: Sweep): [VoiceSet, VoiceSet] {
  const p = wrap(m), i = Math.floor(p), f = p - i;
  const lo = CHARACTERS[i]!, hi = CHARACTERS[(i + 1) % RING]!;
  // The glide between characters, shared by both voices so they sound alike mid-blend.
  const res = Math.min(0.96, lerp(lo.res, hi.res, f) * (0.82 + 0.22 * s.res));
  const drive = lerp(lo.drive, hi.drive, f), multi = lerp(lo.multi, hi.multi, f);
  const env = lerp(lo.env, hi.env, f) * (0.7 + 0.5 * s.env), decay = lerp(lo.decay, hi.decay, f);
  // Cutoff 90 Hz .. 1.6 kHz on a log curve; resonance high means a lower cutoff so the squelch stays polite.
  const cutoff = 90 * (1600 / 90) ** Math.max(0, Math.min(1, s.cutoff)) * (1 - 0.25 * (res - 0.6));
  const gLo = Math.cos(f * Math.PI / 2), gHi = Math.sin(f * Math.PI / 2);
  const set = (char: Character, gain: number): VoiceSet => ({ char, gain, cutoff, res, drive, multi, env, decay });
  // Even index on X, odd on Y.
  return i % 2 === 0 ? [set(lo, gLo), set(hi, gHi)] : [set(hi, gHi), set(lo, gLo)];
}

/**
 * The automatic meld: a slow walk around the ring (a character every 6 to 12 bars), leaning toward Squelch in full
 * sections and Round in breaks. `bar` is the bar count, `seed` keeps each listener's walk their own.
 */
export function autoMeld(bar: number, seed: number): number {
  const phase = (seed % 1000) / 1000 * RING;
  // A steady drift plus a slower wobble so it lingers on some characters and passes others.
  return wrap(phase + bar / 9 + 0.45 * Math.sin(bar / 13 + seed));
}

/** wubuw's cutoff never opens past this, so resonance never rings up in the top octaves. */
export const WUB_CUTOFF_MAX = 1100;

/**
 * One voice's wubuw params for a row: the meld's settings scaled by how acid the blend is (0 round bass .. 1 squelch),
 * with the cutoff capped and the drives softened. Shared by the page and the offline render (tools, tests).
 */
export function wubParams(s: VoiceSet, acidness: number): Record<string, number> {
  const a = acidness;
  return {
    'filter.slope': s.char.slope,
    'filter.cutoff': Math.min(WUB_CUTOFF_MAX, s.cutoff * (0.55 + 0.45 * a)),
    'filter.res': s.res * (0.45 + 0.55 * a),
    'filter.drive': s.drive * 0.8,
    'drive.multi': s.multi * 0.55,
    'filter.env': s.env * (0.35 + 0.65 * a),
    'fenv.decay': s.decay * (a > 0.6 ? 1 : 2),
  };
}
