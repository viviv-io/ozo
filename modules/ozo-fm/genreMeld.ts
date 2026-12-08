// Genre meld: from any genre to any other, directly, without walking the map through the genres between. The puck's
// blend (genres.ts blendAt) only mixes neighbours; a meld instead writes a blend of exactly two genres, A fading out
// and B in, over a planned number of phrases, and the puck slides along the straight line between them on the map so
// the listener sees where it is going. Every pair gets its plan from the rules below (nothing is hand-listed):
//   - Tempo bridging: the meld starts at the tempo playing (no jump), B's tempo is folded by half or double time when that brings it nearer A's (172 DnB from 86
//     gamelan is felt at 86), the felt tempo glides from A's to B's, and at the hand-over (B starts to lead) the clock
//     jumps to B's real tempo: an exact doubling or halving, so the pulse never stutters.
//   - Key: a mode both genres play keeps the tonic; otherwise a brightness swap goes to the relative major or minor,
//     and anything else moves up a fifth. B's mode is the one nearest the current scale (most shared notes).
//   - Length: about 5 BPM of felt tempo a phrase (2 bars), at least 8 phrases between families, 4 within one, 16 at most.
//   - Transition: one of modom's (transitions.gen.json), picked by what changes (drums stop or start, chip, the clock
//     halving or doubling, tempo up or down, colour).
// The composer does the key move at the hand-over (compose.ts meldMode, meldTonic). A meld phrase's puck is kept in the path with its meld code ("a>b@s", plus "~t0" when it started off A's tempo), so a kept moment rebuilds it exactly.
import TRANSITIONS from './transitions.gen.json';
import { ALL_GENRES, type Blend, type Genre } from './genres';

export type TransitionId = keyof typeof TRANSITIONS;
export type KeyMove = 'keep' | 'fifth' | 'relative';

export interface MeldPlan {
  from: Genre; to: Genre;
  /** Phrases (2 bars each) from A to B. */
  phrases: number;
  /** B's tempo times this is the felt tempo the meld glides to: 1, or 0.5 / 2 for half or double time. */
  fold: 0.5 | 1 | 2;
  /** The felt tempo at each end: A's, and B's folded. */
  felt: [number, number];
  key: KeyMove;
  /** B's modes, those A shares first. */
  modes: string[];
  /** modom's transition at the hand-over. */
  fx: TransitionId;
}

const BY_ID = new Map(ALL_GENRES.map((g) => [g.id, g]));
export const genreById = (id: string): Genre | null => BY_ID.get(id) ?? null;

const MAJORISH = new Set<string>(['major', 'lydian', 'mixolydian']);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Half or double time for B when it is clearly nearer A's tempo (and stays a playable tempo). */
export function foldFor(ta: number, tb: number): 0.5 | 1 | 2 {
  let best: 0.5 | 1 | 2 = 1, d = Math.abs(Math.log(tb / ta));
  // Up to 190, or 230 where either side is already past 180 (the chip metal corner, 184 and 200 BPM).
  const top = ta > 180 || tb > 180 ? 230 : 190;
  for (const f of [0.5, 2] as const) {
    const felt = tb * f, dd = Math.abs(Math.log(felt / ta));
    if (felt >= 60 && felt <= top && dd < d - 0.1) { best = f; d = dd; }
  }
  return best;
}

/**
 * The plan from genre `a` to genre `b` (ids), starting at tempo `t0` (default A's own: the engine passes the tempo
 * playing, so a meld never jumps the clock at its start). Null when either is unknown or they are the same.
 */
export function planMeld(a: string, b: string, t0?: number): MeldPlan | null {
  const A = genreById(a), B = genreById(b);
  if (!A || !B || A.id === B.id) return null;
  const start = t0 !== undefined && Number.isFinite(t0) && t0 >= 40 && t0 <= 240 ? Math.round(t0) : A.tempo;
  const fold = foldFor(start, B.tempo), feltB = B.tempo * fold;
  const delta = Math.abs(feltB - start);
  const phrases = clamp(Math.max(Math.ceil(delta / 5), A.family === B.family ? 4 : 8), 4, 16);
  const shared = B.modes.filter((m) => A.modes.includes(m));
  const aMajor = A.modes.every((m) => MAJORISH.has(m)), bMajor = B.modes.every((m) => MAJORISH.has(m));
  const key: KeyMove = shared.length ? 'keep' : aMajor !== bMajor || Math.abs(B.bright - A.bright) >= 0.25 ? 'relative' : 'fifth';
  const modes = [...shared, ...B.modes.filter((m) => !shared.includes(m))];
  const silent = (g: Genre) => g.drums === 'none';
  const fx: TransitionId = silent(B) && !silent(A) ? 'space-out'
    : silent(A) && !silent(B) ? 'reverse-swell'
    : B.drums === 'chip' && A.drums !== 'chip' ? 'crush-out'
    : fold === 2 ? 'tape-stop'
    : fold === 0.5 ? 'riser'
    : feltB - start > 4 ? 'riser'
    : feltB - start < -4 ? 'filter-drop'
    : B.bright - A.bright < -0.3 ? 'filter-drop'
    : 'washout';
  return { from: A, to: B, phrases, fold, felt: [start, feltB], key, modes, fx };
}

/** Where along the meld phrase `k` (1..phrases) sits: a smooth step, so it lingers at each end. */
export const meldS = (plan: MeldPlan, k: number): number => { const t = clamp(k / plan.phrases, 0, 1); return t * t * (3 - 2 * t); };

/** The blend a meld writes at `s` (0: all A, 1: all B). */
export function meldBlend(plan: MeldPlan, s: number): Blend {
  const A = plan.from, B = plan.to, x = clamp(s, 0, 1);
  const weights = x <= 0 ? [{ genre: A, w: 1 }] : x >= 1 ? [{ genre: B, w: 1 }] : [{ genre: A, w: 1 - x }, { genre: B, w: x }];
  const lerp = (k: 'swing' | 'density' | 'chip' | 'acid' | 'pad' | 'bright') => A[k] + (B[k] - A[k]) * x;
  const felt = plan.felt[0] + (plan.felt[1] - plan.felt[0]) * x;
  // A's clock until B leads, then B's: felt / fold is B's real tempo (exactly B's at s = 1).
  const tempo = x < 0.5 ? felt : felt / plan.fold;
  return {
    weights, tempo, swing: lerp('swing'), density: lerp('density'), chip: lerp('chip'), acid: lerp('acid'), pad: lerp('pad'), bright: lerp('bright'),
    meld: { from: A.id, to: B.id, s: x, key: plan.key, modes: plan.modes },
  };
}

/** Where the puck sits on the map at `s`: on the straight line from A to B. */
export const meldPuck = (plan: MeldPlan, s: number) => ({ x: plan.from.x + (plan.to.x - plan.from.x) * s, y: plan.from.y + (plan.to.y - plan.from.y) * s });

/** A meld phrase as kept in a moment's path, and back. */
/** "~t0" is added when the meld started off A's own tempo. */
export const meldCode = (plan: MeldPlan, s: number): string =>
  `${plan.from.id}>${plan.to.id}@${s.toFixed(4)}${plan.felt[0] !== plan.from.tempo ? `~${plan.felt[0]}` : ''}`;
export function blendOfCode(code: string): Blend | null {
  const m = /^([a-z0-9-]+)>([a-z0-9-]+)@([0-9.]+)(?:~([0-9]+))?$/.exec(code);
  const plan = m ? planMeld(m[1]!, m[2]!, m[4] ? Number(m[4]) : undefined) : null;
  return plan ? meldBlend(plan, Number(m![3])) : null;
}

const FX_NAME = TRANSITIONS as Record<string, { name: string }>;

/** The plan in words, for the page: "16 bars · 72 → 87 BPM felt, then 174 (double time) · key kept · Space out". */
export function meldWords(plan: MeldPlan): string {
  const [ta, tb] = plan.felt.map(Math.round) as [number, number];
  const tempo = plan.fold === 1
    ? (ta === tb ? `${ta} BPM throughout` : `${ta} → ${tb} BPM`)
    : `${ta} → ${tb} BPM felt, then ${plan.to.tempo} (${plan.fold === 0.5 ? 'double' : 'half'} time)`;
  const key = plan.key === 'keep' ? `key kept (${plan.modes[0]})` : plan.key === 'relative' ? 'to the relative key' : 'up a fifth';
  return `${plan.phrases * 2} bars · ${tempo} · ${key} · ${FX_NAME[plan.fx]?.name ?? plan.fx}`;
}
