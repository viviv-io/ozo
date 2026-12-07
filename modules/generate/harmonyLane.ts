// The harmony lane: real chords for the generator, from theory's plan(). The steering picks the scale and the
// progression (tension and brightness choose the scale on B, the mood word and the leading groove choose the
// progression), a new plan comes every 32 bars for variety, and a steering move lands at the next 4-bar line. The
// engine plays the lane's chords: its bass sits on their roots, the pad voice-leads them, tonal samples are pitched
// to them. Pure script (theory runs on script); a plan that fails leaves the engine's own progression.

import { plan as theoryPlan, type PlanRequest, type SongPlan } from 'theory';
import type { ExternalChord, ExternalHarmony } from './flow/engine';
import type { Dials } from './steer';

export interface LaneChord extends ExternalChord { roman: string; key: string; progression: string }
export interface LaneRequest { key: string; mood: string; genre: string; chordBars?: number }

/** Bars per plan; a plan's progression repeats inside it. */
export const SECTION_BARS = 16;
/** A new seed (so a new progression can come) every this many sections. */
const SECTIONS_PER_SEED = 2;
/** Where a steering move lands: the next multiple of this many bars. */
const LAND_EVERY = 4;

/** The scale on B for the steering: the owner's keys first (B harmonic minor, B melodic minor), Phrygian when tense and dark. */
export function scaleFor(d: Pick<Dials, 'tension' | 'brightness'>, tonic = 'B'): string {
  const t = d.tension, b = d.brightness;
  if (t >= 0.7 && b < 0.4) return `${tonic} phrygian`;
  if (t >= 0.55) return `${tonic} harmonic minor`;
  if (b >= 0.6 && t < 0.45) return `${tonic} melodic minor`;
  return `${tonic} minor`;
}

/** The mood word theory's progression library understands, from a steering mood (or the dials, for custom). */
export function moodWord(mood: string, d: Pick<Dials, 'tension' | 'brightness'>): string {
  const map: Record<string, string> = { calm: 'melancholy', dark: 'dark', euphoric: 'epic', gritty: 'tense', dreamy: 'dreamy' };
  if (map[mood]) return map[mood];
  return d.tension > 0.6 ? 'tense' : d.brightness < 0.4 ? 'dark' : 'melancholy';
}

/** `key`: a tonic ('F#') for the steering's scale on it, or a whole key ('C# lydian') that holds whatever the dials say. */
export function requestFor(mood: string, d: Dials, leader: string, key = 'B'): LaneRequest {
  return {
    key: key.includes(' ') ? key : scaleFor(d, key),
    mood: moodWord(mood, d),
    genre: leader === 'Jungle' ? 'jungle' : 'halftime',
    // Tense and busy: a chord a bar. Otherwise the progression's own rhythm.
    ...(d.tension > 0.75 && d.density > 0.6 ? { chordBars: 1 } : {}),
  };
}

const same = (a: LaneRequest | null, b: LaneRequest) => Boolean(a) && a!.key === b.key && a!.mood === b.mood && a!.genre === b.genre && a!.chordBars === b.chordBars;

export interface PlanEvent { bar: number; reason: string; request: LaneRequest; plan: SongPlan }

export class HarmonyLane implements ExternalHarmony {
  private plan: SongPlan | null = null;
  private planned: LaneRequest | null = null;
  private start = 1;
  private sectionSeed = -1;
  private now: LaneChord | null = null;
  failures = 0;

  constructor(
    private readonly seed: number,
    private readonly request: () => LaneRequest,
    private readonly onPlan?: (e: PlanEvent) => void,
    private readonly make: (r: PlanRequest) => SongPlan = theoryPlan,
  ) {}

  /** Asked by the engine at every bar line (bars count from 1). */
  chordAt(bar: number): LaneChord | null {
    const want = this.request();
    const rel = bar - this.start;
    const seedIx = Math.floor((bar - 1) / (SECTION_BARS * SECTIONS_PER_SEED));
    if (!this.plan) this.replan(bar, want, seedIx, 'start');
    else if (seedIx !== this.sectionSeed) this.replan(bar, want, seedIx, 'new section');
    else if (!same(this.planned, want) && rel % LAND_EVERY === 0) this.replan(bar, want, seedIx, 'steering');
    else if (rel >= SECTION_BARS) this.start = bar; // the plan repeats
    if (!this.plan) return null;
    return (this.now = this.chordIn(this.plan, bar - this.start));
  }

  current(): LaneChord | null { return this.now; }
  currentPlan(): SongPlan | null { return this.plan; }

  private replan(bar: number, want: LaneRequest, seedIx: number, reason: string): void {
    try {
      const p = this.make({ key: want.key, mood: want.mood, genre: want.genre, bars: SECTION_BARS, ...(want.chordBars ? { chordBars: want.chordBars } : {}), seed: `${this.seed}-${seedIx}` });
      if (!p.timeline.length || !p.chords.length) throw new Error('empty plan');
      this.plan = p;
      this.planned = want;
      this.start = bar;
      this.sectionSeed = seedIx;
      this.onPlan?.({ bar, reason, request: want, plan: p });
    } catch {
      this.failures += 1; // keep the old plan (or none: the engine's own progression plays)
      if (this.plan) this.start = bar;
    }
  }

  private chordIn(p: SongPlan, rel: number): LaneChord {
    const total = p.timeline.reduce((m, s) => Math.max(m, s.start + s.beats), 0) || 4;
    const beat = (rel * 4) % total;
    const slot = p.timeline.find((s) => beat >= s.start && beat < s.start + s.beats) ?? p.timeline[0];
    const c = p.chords[slot.chord];
    return { root: c.pcs[0], pcs: [...c.pcs], name: c.name, roman: c.roman, key: p.key, progression: p.progression.romans.join(' ') };
  }
}

/** A chord as a key for the stay-in-key gate: its root, minor when it has a minor third and no major one. */
export function chordKey(c: Pick<ExternalChord, 'root' | 'pcs'>): { tonic: number; mode: 'minor' | 'major' } {
  const has = (n: number) => c.pcs.some((p) => ((p - c.root) % 12 + 12) % 12 === n);
  return { tonic: c.root, mode: has(3) && !has(4) ? 'minor' : 'major' };
}
