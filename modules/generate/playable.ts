// Generate as a playable engine for the ozo logo's powers (modules/bus/playable): its tape deck on the output, its
// tempo and bar grid (so powers land on sixteenths and beats), Summon as a modom mood visit that comes home on its
// own after eight bars, and Overload as a two-bar swing of the macros (grit, width, energy) that goes back exactly.
import { MOODS } from '../moods';
import { barGrid, registerPlayable, type PlayableEngine } from '../bus/playable';
import type { Generator } from './generator';
import { nearestMood } from './mood/driver';

/** Summon's pick: a mood that isn't the one playing, by a seeded-ish roll. Pure. */
export function summonPick(current: string, rand: () => number = Math.random): string {
  const pool = Object.keys(MOODS).filter((id) => id !== current && id !== 'neutral');
  return pool[Math.floor(rand() * pool.length)] ?? 'dreamy';
}

/** How many bars a summoned mood stays before it goes home. */
export const SUMMON_BARS = 8;

export function generatePlayable(gen: Generator): PlayableEngine {
  let visit: { off: () => void } | null = null;
  let before: Generator['modom']['macros'] | null = null;
  return {
    id: 'generate',
    label: 'Generate',
    get deck() { return gen.deck; },
    playing: () => gen.flow.isPlaying && !!gen.deck,
    tempo: () => gen.voices.currentBar?.tempo ?? null,
    grid: () => { const b = gen.voices.currentBar; return b ? barGrid(b.time, b.barSeconds) : null; },
    summon: () => {
      if (!gen.flow.isPlaying || visit) return null;
      const home = gen.modom.macros;
      const id = summonPick(nearestMood(home));
      gen.modom.setMood(id, 2);
      let bars = 0;
      const off = gen.voices.onBar(() => {
        if (++bars < SUMMON_BARS + 1) return;
        off(); visit = null;
        gen.modom.moveTo(home, 2, { dials: null, why: 'summon over' });
      });
      visit = { off };
      return `Summoned ${MOODS[id]?.name ?? id} for ${SUMMON_BARS} bars.`;
    },
    overload: (on) => {
      if (!gen.flow.isPlaying) return;
      if (on) {
        before ??= gen.modom.macros;
        const b = before;
        gen.modom.moveTo({ ...b, grit: Math.min(1, b.grit + 0.35), width: 0.95, energy: Math.min(1, b.energy + 0.25), brightness: Math.min(1, b.brightness + 0.15) }, 1, { now: false, dials: null, why: 'overload' });
      } else if (before) {
        gen.modom.moveTo(before, 2, { dials: null, why: 'overload over' });
        before = null;
      }
    },
  };
}

/** Register a generator once (session.ts calls this when it makes one). */
const done = new WeakSet<Generator>();
export function offerGenerator(gen: Generator): void {
  if (done.has(gen)) return;
  done.add(gen);
  registerPlayable(generatePlayable(gen));
}
