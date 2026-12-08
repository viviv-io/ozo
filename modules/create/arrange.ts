// Full-length arrangements, rolled from a seed (experiment/spark-station, 8 Dec 2026: "we roll the dice and get full
// length songs"). Pure and import-free, so Create's song sketch and ozo fm's spark station (ozo factory) share it.
// A song is intro, builds, drops, breaks and an outro, sized to a target length in bars. Each repeat of a section kind
// gets a `variant` number (0 the first time), which the pattern makers use to vary the second drop from the first.

export type ArrangeKind = 'intro' | 'build' | 'drop' | 'break' | 'outro';
export interface Block { kind: ArrangeKind; bars: number; variant: number }

/** Song lengths Create offers: a sketch (what Spark me always made), a short song and a full one. */
export const LENGTHS = [
  { id: 'sketch', label: 'Sketch', seconds: 45 },
  { id: 'song', label: 'Song', seconds: 90 },
  { id: 'full', label: 'Full song', seconds: 180 },
] as const;
export type LengthId = (typeof LENGTHS)[number]['id'];

/** How much each kind lifts the music (0..1): Create's SECTION_KINDS energies, shared so fm uses the same curve. */
export const ENERGY: Record<ArrangeKind, number> = { intro: 0.3, build: 0.6, drop: 1, break: 0.4, outro: 0.25 };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Bars that last about `seconds` at `tempo` (4/4), rounded to whole 4-bar phrases. */
export const barsFor = (seconds: number, tempo: number) => Math.max(8, Math.round((seconds * tempo) / 240 / 4) * 4);

/**
 * A rolled arrangement of about `targetBars` bars. Short targets give the old sketch (build, drop, break, drop,
 * outro); longer ones add an intro and more build-drop-break rounds, and stretch drops to 16 bars. Every section is
 * 4, 8 or 16 bars (Create's length button steps through those), and the total lands within 4 bars of the target.
 */
export function rollArrangement(seed: number, targetBars: number): Block[] {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const out: { kind: ArrangeKind; bars: number }[] = [];
  const push = (kind: ArrangeKind, bars: number) => out.push({ kind, bars });
  const total = () => out.reduce((a, b) => a + b.bars, 0);
  if (targetBars <= 40) {
    push('build', 4); push('drop', 8); push('break', 8); push('drop', 8); push('outro', 4);
  } else {
    const dropBars = targetBars >= 96 ? 16 : 8;
    push('intro', pick([4, 8, 8]));
    push('build', 8); push('drop', dropBars);
    // more rounds while there is room for a break, a build and a drop before the outro
    const outro = pick([4, 8]);
    // a round is a break, maybe a build, and a drop; smaller pieces when the room is short (slow songs have few bars)
    for (let room = targetBars + 2 - total() - outro; room >= 4 + 8; room = targetBars + 2 - total() - outro) {
      const drop = room >= 4 + dropBars ? dropBars : 8;
      const brk = room - drop >= 8 && r() >= 0.3 ? 8 : 4;
      push('break', brk);
      const left = room - drop - brk;
      if (left >= 4 && r() < 0.75) push('build', left >= 8 ? pick([4, 8]) : 4);
      push('drop', drop);
    }
    push('outro', outro);
  }
  // land near the target: stretch or shrink the first drops and the intro, a phrase at a time
  for (let guard = 0; guard < 24 && Math.abs(total() - targetBars) > 4; guard++) {
    const grow = total() < targetBars;
    let i = out.findIndex((b) => (grow ? b.bars < 16 && b.kind !== 'outro' : b.bars > 4 && b.kind !== 'drop'));
    if (i < 0) i = out.findIndex((b) => (grow ? b.bars < 16 : b.bars > 4));
    if (i < 0) break;
    out[i]!.bars = grow ? (out[i]!.bars === 4 ? 8 : 16) : out[i]!.bars === 16 ? 8 : 4;
  }
  const seen: Partial<Record<ArrangeKind, number>> = {};
  return out.map((b) => { const v = seen[b.kind] ?? 0; seen[b.kind] = v + 1; return { ...b, variant: v }; });
}

export const totalBars = (blocks: readonly { bars: number }[]) => blocks.reduce((a, b) => a + b.bars, 0);
