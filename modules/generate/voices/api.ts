// The station API: what the broadcast agent calls for owner and viewer commands (!genre, !keygen, !sing, !drop,
// !build, !breakdown, !bpm, !key, !slowmo, !double, !rewind, and the lead-voice poll). One object per Generator:
// `stationApi(gen)`. Every move lands on a bar line; every call returns a plain result the chat bot can read out,
// and `state()` is what a now-playing panel shows. Script only (runs_on: script): no model.
import type { MelodicBar } from '../flow/engine';
import { MOODS, NUDGES, toDials, type MacroState, type Nudge } from '../../moods';
import type { Generator } from '../generator';
import type { MoodState } from '../mood/driver';
import type { Dials } from '../steer';
import { ALLOWED, ENGINE_NAMES, presetLabel, presetsOf } from './catalog';
import { GENRE_IDS, genreId, genreName } from './genres';
import type { VoicesState } from './host';
import type { CapMode, EngineId, PartId, PartMode } from './types';
import { voicesFor } from './voiceMap';

export type Section = 'normal' | 'build' | 'drop' | 'breakdown' | 'slowmo' | 'double' | 'rewind';
export type Result = { ok: true; say: string } | { ok: false; say: string };

export interface StationState {
  playing: boolean;
  genre: string | null;
  genreName: string;
  key: string;
  chord: string;
  tempo: number;
  bar: number;
  section: { kind: Section; untilBar: number | null };
  /** "lead: pipip · bass: 3-Osc" (empty: all built-in), plus the voices panel's detail. */
  credit: string;
  voices: VoicesState;
  lead: { options: LeadOption[]; current: string };
  /** modom: the mood, its macros and any transition playing. */
  mood: MoodState;
}

export interface LeadOption { id: string; label: string; engine: EngineId; preset: string }

const KEEP = { keepGenre: true };
const ok = (say: string): Result => ({ ok: true, say });
const no = (say: string): Result => ({ ok: false, say });

export class StationApi {
  private section: { kind: Section; untilBar: number | null; restore: ((natural: boolean, at: MelodicBar | null) => void) | null } = { kind: 'normal', untilBar: null, restore: null };
  private queued: ((b: MelodicBar) => void)[] = [];

  constructor(private gen: Generator) {
    gen.voices.onBar((b) => this.onBar(b));
  }

  // ---------- genre and voices ----------

  /** !genre <name>. */
  setGenre(name: string): Result {
    const id = this.gen.setGenre(name);
    if (!id) return no(`No genre "${name}". Try: ${GENRE_IDS.slice(0, 8).join(', ')} …`);
    return ok(`Genre: ${genreName(id)}, blending in now.`);
  }

  genres(): { id: string; name: string }[] { return GENRE_IDS.map((id) => ({ id, name: genreName(id) })); }

  /** A part played by one of our engines ('builtin' puts the built-in sound back). preset: the engine's first when left out. */
  setVoice(part: PartId, engine: EngineId, preset?: string): Result {
    if (!ALLOWED[part]?.includes(engine)) return no(`${ENGINE_NAMES[engine] ?? engine} can't play the ${part}.`);
    if (engine === 'builtin') { this.gen.voices.setVoice(part, { engine: 'builtin', preset: 'Built-in' }); return ok(`${part}: built-in from the next bar.`); }
    const presets = presetsOf(engine);
    const p = preset ? presets.find((x) => x.toLowerCase() === preset.toLowerCase()) : presets[0];
    if (!p) return no(`${ENGINE_NAMES[engine]} has no preset "${preset}".`);
    this.gen.voices.setVoice(part, { engine, preset: p });
    return ok(`${part}: ${ENGINE_NAMES[engine]} (${presetLabel(engine, p)}) from the next bar.`);
  }

  /** The A/B switch: every part (or one) built-in or ours. */
  useOurs(part: PartId | 'all', on: boolean): Result {
    this.gen.voices.setMode(part, (on ? 'ours' : 'builtin') as PartMode);
    return ok(`${part === 'all' ? 'Every part' : part}: ${on ? 'our engines' : 'built-in'} from the next bar.`);
  }

  setCapMode(mode: CapMode): void { this.gen.voices.setCapMode(mode); }

  /** !sing <word>: vovov sings it over the next phrase. */
  sing(word: string): Result {
    const r = this.gen.voices.sing(word);
    return r.ok ? ok(`vovov sings "${r.word}" from the next phrase.`) : no(`Can't sing that: ${r.reason}.`);
  }

  /** !keygen [tune]: a pipip tune over Generate for one loop (or `loops`), with its card for the overlay. */
  keygen(tune?: string, loops = 1): Result & { card?: { title: string; engine: string } } {
    this.gen.voices.chipMode(true, tune ?? null, loops);
    return { ...ok(`Keygen: pipip plays ${tune ? `"${tune}"` : 'a tune'} from the next bar.`), card: { title: tune ?? 'pipip', engine: 'pipip' } };
  }

  /** chipMode on or off (on stays until off unless `loops` is given). */
  chipMode(on: boolean, tune?: string, loops?: number): Result {
    this.gen.voices.chipMode(on, tune ?? null, loops ?? null);
    return ok(on ? 'Chip mode from the next bar.' : 'Back from chip mode at the next bar.');
  }

  tunes(): Promise<string[]> { return this.gen.voices.tuneNames(); }

  // ---------- sections (each lands on the next bar line, and comes back by itself) ----------

  /**
   * !drop: modom's filter drop closes over the next bar and opens on the downbeat into a gritty mood; energy full for
   * `bars`. Then the dials and macros go back to where they were.
   */
  drop(bars = 16): Result {
    if (!this.gen.flow.isPlaying) return no('Generate is not playing.');
    const n = clampBars(bars);
    const before = this.snapshot();
    this.gen.modom.command('drop', {
      dials: null,
      onStart: (b) => this.begin('drop', b.bar + 1 + n, before, () => this.restore(before)),
      onLand: () => this.dropIn(before),
    });
    return ok('Drop from the next bar.');
  }

  /** !build: modom's riser over `bars` (from the next phrase line) toward a bright mood, energy and tension up, then the drop. */
  build(bars = 8): Result {
    if (!this.gen.flow.isPlaying) return no('Generate is not playing.');
    const n = clampBars(bars);
    const before = this.snapshot();
    this.gen.modom.command('build', {
      bars: n,
      dials: { ...toDials(MOODS.bright!.targets), energy: 0.9, tension: 0.85, density: 0.8 },
      onStart: (b) => this.begin('build', b.bar + n, before, (natural, at) => {
        if (natural && at) {
          // The riser was the lead-in: the drop lands right on this bar, no second filter sweep.
          const m = 16;
          this.gen.modom.moveTo(MOODS.gritty!.targets, 1, { now: true, why: '!drop after the build' });
          this.dropIn(before);
          this.begin('drop', at.bar + m, before, () => this.restore(before));
        } else this.restore(before);
      }),
    });
    return ok(`Build for ${n} bars from the next phrase, then the drop.`);
  }

  /** !breakdown: modom's space out over `bars` (from the next phrase line) into a dreamy mood, drums thinned. */
  breakdown(bars = 8): Result {
    if (!this.gen.flow.isPlaying) return no('Generate is not playing.');
    const n = clampBars(bars);
    const before = this.snapshot();
    this.gen.modom.command('breakdown', {
      bars: n,
      dials: { ...toDials(MOODS.dreamy!.targets), density: 0.15, space: 0.85 },
      onStart: (b) => {
        this.begin('breakdown', b.bar + n, before, () => { this.gen.flow.setSoundscape(0); this.restore(before); });
        this.gen.flow.setSoundscape(0.75);
      },
    });
    return ok(`Breakdown for ${n} bars from the next phrase.`);
  }

  /** !rewind: modom's tape stop over 2 bars, then the motif from the top (the session's seed) on the downbeat. */
  rewind(): Result {
    if (!this.gen.flow.isPlaying) return no('Generate is not playing.');
    this.gen.modom.command('rewind', {
      dials: null,
      onStart: (b) => this.gen.log.add('section', b.time, { section: 'rewind', bars: 2, runs_on: 'script' }),
      onLand: () => this.gen.flow.setSeed(this.gen.seed),
    });
    return ok('Rewind: tape stop from the next bar.');
  }

  // ---------- moods (modom) ----------

  /** The moods modom knows. */
  moods(): { id: string; name: string; line: string }[] { return Object.values(MOODS).map((m) => ({ id: m.id, name: m.name, line: m.line })); }

  /** Straight to a mood over `bars`. */
  mood(id: string, bars = 4): Result {
    const m = MOODS[id.toLowerCase()];
    if (!m) return no(`No mood "${id}". Try: ${Object.keys(MOODS).join(', ')}.`);
    this.gen.modom.setMood(m.id, bars);
    return ok(`Mood: ${m.name}, over ${bars} bars from the next bar.`);
  }

  /** A nudge word from a poll or the owner ("dreamier", "darker", "grittier", ...). */
  nudge(word: string): Result {
    const w = word.toLowerCase().trim() as Nudge;
    if (!NUDGES.includes(w)) return no(`No nudge "${word}". Try: ${NUDGES.join(', ')}.`);
    this.gen.modom.nudge(w);
    return ok(`A little ${w}, from the next bar.`);
  }

  /** Slow mood drift around the genre's home mood (one move every `everyBars`). */
  drift(on: boolean, everyBars = 16): Result {
    this.gen.modom.setDrift(on, everyBars);
    return ok(on ? `Mood drift on, a move every ${everyBars} bars.` : 'Mood drift off.');
  }

  /** !bpm <n>: the written tempo (60..180); the clock glides there. */
  bpm(n: number): Result {
    if (!Number.isFinite(n) || n < 60 || n > 180) return no('Tempo between 60 and 180.');
    this.gen.flow.patch({ tempo: Math.round(n) });
    return ok(`Tempo heading to ${Math.round(n)}.`);
  }

  /** !key <key>: "F#", "B harmonic minor", "C# lydian". The key walks there in the music's own style. */
  key(name: string): Result {
    try { this.gen.setKey(name); } catch { return no(`Not a key: ${name}.`); }
    return ok(`Key heading to ${this.gen.key}.`);
  }

  /** !slowmo: half the written tempo for `bars`. */
  slowmo(bars = 8): Result { return this.tempoFor('slowmo', 0.5, bars); }

  /** !double: double time for `bars` (written tempo capped at 180). */
  double(bars = 8): Result { return this.tempoFor('double', 2, bars); }

  // ---------- the lead-voice poll ----------

  /** The choices a viewer poll offers for the lead (built-in, each engine with the genre's or a stock preset). */
  leadOptions(): LeadOption[] {
    const genre = this.gen.genreNow;
    const map = voicesFor(genre);
    const vocal = map.vocal.engine === 'vox' ? map.vocal.preset : 'halftime_dark_growl_vowel';
    const opts: LeadOption[] = [
      { id: 'builtin', label: 'Built-in', engine: 'builtin', preset: 'Built-in' },
      { id: '3osc', label: '3-Osc pluck', engine: 'three-osc', preset: 'Rubber Pluck' },
      { id: 'wavetable', label: 'Wavetable keys', engine: 'wavetable', preset: 'Morph Keys' },
      { id: 'pipip', label: 'pipip pulse', engine: 'chip', preset: 'NES pulse 25' },
      { id: 'vovov', label: 'vovov voice', engine: 'vox', preset: vocal },
    ];
    return opts;
  }

  /** The poll's winner (an option id from leadOptions). */
  setLead(id: string): Result {
    const o = this.leadOptions().find((x) => x.id === id);
    if (!o) return no(`No lead option "${id}".`);
    return this.setVoice('lead', o.engine, o.preset);
  }

  // ---------- state ----------

  state(): StationState {
    const s = this.gen.state();
    const v = this.gen.voices.state();
    const lead = v.parts.find((p) => p.part === 'lead')!;
    return {
      playing: s.playing, genre: s.genre, genreName: s.genre ? genreName(s.genre) : s.leader, key: s.key, chord: s.chord, tempo: s.tempo, bar: s.bar,
      section: { kind: this.section.kind, untilBar: this.section.untilBar }, credit: v.credit, voices: v,
      mood: this.gen.modom.state(),
      lead: { options: this.leadOptions(), current: lead.mode === 'builtin' ? 'builtin' : this.leadOptions().find((o) => o.engine === lead.engine)?.id ?? lead.engine },
    };
  }

  // ---------- inside ----------

  private tempoFor(kind: Section, factor: number, bars: number): Result {
    return this.queue(kind, bars, () => {
      const written = this.gen.flow.snapshot().params.tempo;
      this.gen.flow.patch({ tempo: Math.min(180, Math.max(40, written * factor)) });
      return () => this.gen.flow.patch({ tempo: written });
    }, `${kind === 'slowmo' ? 'Half' : 'Double'} time for ${bars} bars.`);
  }

  /** A section from the next bar line for `bars` (tempo sections); the one before it ends (and restores) first. */
  private queue(kind: Section, bars: number, start: (b: MelodicBar) => (natural: boolean) => void, say: string): Result {
    if (!this.gen.flow.isPlaying) return no('Generate is not playing.');
    const n = clampBars(bars);
    this.queued.push((b) => {
      const restore = start(b);
      this.begin(kind, b.bar + n, null, (natural) => restore(natural));
    });
    return ok(say);
  }

  /** A section starts: the one before it ends first (not naturally), drift holds off, and it is logged. */
  private begin(kind: Section, untilBar: number, _before: Before | null, restore: (natural: boolean, at: MelodicBar | null) => void): void {
    this.end(false, null);
    this.section = { kind, untilBar, restore };
    this.gen.modom.hold = true;
    const b = this.gen.voices.currentBar;
    this.gen.log.add('section', b?.time ?? 0, { section: kind, until_bar: untilBar, runs_on: 'script' });
  }

  private end(natural: boolean, at: MelodicBar | null): void {
    const r = this.section.restore;
    this.section = { kind: 'normal', untilBar: null, restore: null };
    this.gen.modom.hold = false;
    if (r) { try { r(natural, at); } catch (err) { console.error('[station] section restore failed', err); } }
  }

  private snapshot(): Before { return { dials: this.gen.mood().dials, macros: this.gen.modom.macros }; }

  /** The drop itself: everything in, energy full. */
  private dropIn(before: Before): void {
    this.gen.flow.setSoundscape(0);
    this.gen.steer({ ...toDials(MOODS.gritty!.targets), energy: 1, density: Math.max(before.dials.density, 0.75), brightness: Math.max(before.dials.brightness, 0.6) }, 0.3, KEEP);
  }

  /** Dials and macros back to where they were before the section. */
  private restore(before: Before): void {
    this.gen.steer({ energy: before.dials.energy, density: before.dials.density, brightness: before.dials.brightness, tension: before.dials.tension, space: before.dials.space }, 6, KEEP);
    this.gen.modom.moveTo(before.macros, 4, { now: true, why: 'section over' });
  }

  private onBar(b: MelodicBar): void {
    if (this.section.untilBar !== null && b.bar >= this.section.untilBar) this.end(true, b);
    const q = this.queued.splice(0);
    for (const f of q) { try { f(b); } catch (err) { console.error('[station] command failed', err); } }
  }
}

interface Before { dials: Dials; macros: MacroState }
const clampBars = (bars: number) => Math.max(1, Math.min(64, Math.round(bars)));

/** The one StationApi for a generator (made on first ask). */
const apis = new WeakMap<Generator, StationApi>();
export function stationApi(gen: Generator): StationApi {
  let a = apis.get(gen);
  if (!a) apis.set(gen, (a = new StationApi(gen)));
  return a;
}
