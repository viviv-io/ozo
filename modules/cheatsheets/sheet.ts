// Cheat sheets, the portable core: no React, no ozo imports. A sheet is built from three plain inputs: an engine's
// param list (any object shaped like ParamLike), its notes (drafted text that passed checkDraft), and the shortcut
// registry's commands for the sheet's scope. Every param gets a row, notes or not: a missing note falls back to the
// lexicon (plain words by label) and a sweet spot around the default, so a sheet never skips a knob.

export interface ParamLike {
  id: string; label: string; group: string;
  min: number; max: number; step: number; default: number;
  unit?: string; curve?: 'linear' | 'log'; options?: readonly string[];
}
export interface ParamNote { words?: string; sweet?: [number, number] }
export interface Recipe { title: string; listen: string; set: Record<string, number> }
export interface Provenance { model: string; host: string; drafted: string; checked: string; rejected: string[] }
export interface EngineNotes { engine: string; overview?: string; params: Record<string, ParamNote>; recipes: Recipe[]; provenance?: Provenance }

export interface ShortcutLike { id: string; label: string; keys?: string; description?: string; scope: string }
export interface SheetRow { id: string; label: string; words: string; range: string; sweet: string; source: 'notes' | 'lexicon'; cc?: number }
export interface SheetGroup { title: string; rows: SheetRow[] }
export interface Sheet {
  id: string; title: string; subtitle?: string; overview?: string;
  groups: SheetGroup[]; recipes: Recipe[]; shortcuts: ShortcutLike[];
  /** Plain tips (page sheets). */
  tips?: readonly string[];
  provenance?: Provenance;
}

const round = (v: number, step: number) => {
  const d = step >= 1 ? 0 : Math.min(4, Math.max(0, Math.ceil(-Math.log10(step))));
  return Number(v.toFixed(d));
};
const snap = (p: ParamLike, v: number) => round(Math.min(p.max, Math.max(p.min, Math.round((v - p.min) / p.step) * p.step + p.min)), p.step);

export function fmtValue(p: ParamLike, v: number): string {
  if (p.options) return p.options[Math.round(v)] ?? String(v);
  const n = round(v, p.step);
  return `${n}${p.unit ? ` ${p.unit}` : ''}`;
}
export const fmtRange = (p: ParamLike) => (p.options ? p.options.join(' / ') : `${fmtValue(p, p.min)} to ${fmtValue(p, p.max)}`);

/** Plain words by label, for params without a checked note. Ordered: first match wins. */
const LEXICON: Array<[RegExp, string]> = [
  [/cutoff|freq(uency)?$/i, 'Where the filter starts cutting: lower is darker, higher is brighter'],
  [/res(onance)?|^q$|emphasis/i, 'Boosts the filter edge; high values whistle and ring'],
  [/attack/i, 'How long a note takes to reach full level'],
  [/decay/i, 'How long it falls from the peak to the sustain level'],
  [/sustain/i, 'The level held while the key stays down'],
  [/release/i, 'How long the sound fades after the key lets go'],
  [/hold/i, 'How long the envelope waits at its peak'],
  [/env(elope)? ?(amt|amount|depth)?$|env$/i, 'How far the envelope pushes this control'],
  [/detune|fine/i, 'Small pitch offset; a little thickens, a lot sounds out of tune'],
  [/octave|oct$/i, 'Moves the pitch in whole octaves'],
  [/coarse|semi|transpose|pitch|tune/i, 'Moves the pitch up or down'],
  [/ratio/i, 'Frequency multiple against the note; whole numbers sound harmonic'],
  [/wave|shape|type|model|mode|kind|table/i, 'Picks the basic character of the sound'],
  [/level|vol(ume)?|gain|amount|mix|amp/i, 'How loud this part is in the mix'],
  [/pan|width|spread|stereo/i, 'Where the sound sits left to right, or how wide'],
  [/rate|speed/i, 'How fast it moves'],
  [/depth|amt|intensity/i, 'How strongly it moves the target'],
  [/drive|dist|sat|crush|bits?$|fold/i, 'Adds grit and harmonics; more is harsher'],
  [/glide|porta/i, 'How long pitch slides between notes'],
  [/size|room|space|verb|reverb/i, 'How big the space around the sound feels'],
  [/delay|time/i, 'A time setting; longer is slower or further apart'],
  [/noise|breath|air/i, 'Adds a hissy, breathy layer'],
  [/density|grains?|count/i, 'How many pieces play at once'],
  [/pos(ition)?|start|offset/i, 'Where in the source it reads from'],
  [/feedback|fb/i, 'Feeds the output back in; more is wilder'],
  [/damp|tone|bright|colou?r|tilt/i, 'Tilts the sound darker or brighter'],
  [/sync/i, 'Locks one oscillator to another for a tearing edge'],
  [/vel(ocity)?/i, 'How much playing harder changes the sound'],
  [/key ?track|kbd|track/i, 'How much higher notes open or move this control'],
];
export function lexiconWords(p: ParamLike): string {
  const hay = `${p.label} ${p.id.split('.').pop()}`;
  for (const [re, w] of LEXICON) if (re.test(hay)) return w;
  return p.options ? `Chooses the ${p.label.toLowerCase()}` : `Sets the ${p.group.toLowerCase()} ${p.label.toLowerCase()}`;
}
/** Sweet spot when no note gives one: the middle half of the range, centred on the default (a log curve works in ratios). */
export function defaultSweet(p: ParamLike): [number, number] {
  if (p.options) return [p.min, p.max];
  if (p.curve === 'log' && p.min > 0) {
    const span = Math.log(p.max / p.min) / 8;
    return [snap(p, p.default / Math.exp(span)), snap(p, p.default * Math.exp(span))];
  }
  const half = (p.max - p.min) / 8;
  return [snap(p, p.default - half), snap(p, p.default + half)];
}

/** Keeps only lines that agree with the params. Returns the clean notes and why each dropped line went. */
export function checkDraft(engine: string, params: readonly ParamLike[], raw: unknown): { notes: EngineNotes; rejected: string[] } {
  const rejected: string[] = [];
  const by = new Map(params.map((p) => [p.id, p]));
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: EngineNotes = { engine, params: {}, recipes: [] };
  if (typeof r.overview === 'string' && r.overview.trim()) out.overview = r.overview.trim();
  const ps = (r.params && typeof r.params === 'object' ? r.params : {}) as Record<string, unknown>;
  for (const [id, v] of Object.entries(ps)) {
    const p = by.get(id);
    if (!p) { rejected.push(`${id}: no such param`); continue; }
    const n = (v && typeof v === 'object' ? v : {}) as { words?: unknown; sweet?: unknown };
    const note: ParamNote = {};
    if (typeof n.words === 'string' && n.words.trim()) {
      const w = n.words.trim().replace(/\s+/g, ' ');
      if (/\d/.test(w)) rejected.push(`${id}: words hold a number`);
      else if (w.split(' ').length > 18) rejected.push(`${id}: words too long`);
      else note.words = w;
    }
    if (Array.isArray(n.sweet) && n.sweet.length === 2 && n.sweet.every((x) => typeof x === 'number' && Number.isFinite(x))) {
      let [lo, hi] = (n.sweet as number[]).slice().sort((a, b) => a - b);
      if (hi < p.min || lo > p.max) rejected.push(`${id}: sweet spot outside ${p.min}..${p.max}`);
      else if (!p.options && p.max > p.min && (Math.min(hi, p.max) - Math.max(lo, p.min)) / (p.max - p.min) > 0.85) rejected.push(`${id}: sweet spot is the whole range`);
      else {
        lo = snap(p, lo); hi = snap(p, hi);
        if (p.options || hi > lo || p.step >= (p.max - p.min)) note.sweet = [lo, hi];
        else rejected.push(`${id}: sweet spot collapsed`);
      }
    }
    if (note.words || note.sweet) out.params[id] = note;
  }
  for (const rc of Array.isArray(r.recipes) ? r.recipes : []) {
    const c = (rc && typeof rc === 'object' ? rc : {}) as { title?: unknown; listen?: unknown; set?: unknown };
    if (typeof c.title !== 'string' || !c.set || typeof c.set !== 'object') { rejected.push('recipe: malformed'); continue; }
    const set: Record<string, number> = {};
    let bad = '';
    for (const [id, raw] of Object.entries(c.set as Record<string, unknown>)) {
      const p = by.get(id);
      if (!p) { bad = `${id} is not a param`; break; }
      // A choice may come as its label ("Saw"); a number may come as text ("6").
      const opt = typeof raw === 'string' && p.options ? p.options.findIndex((o) => o.toLowerCase() === raw.trim().toLowerCase()) : -1;
      const v = opt >= 0 ? opt : typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw;
      if (typeof v !== 'number' || v < p.min || v > p.max) { bad = `${id}=${String(v)} outside ${p.min}..${p.max}`; break; }
      set[id] = snap(p, v);
    }
    if (bad || !Object.keys(set).length) { rejected.push(`recipe "${c.title}": ${bad || 'empty'}`); continue; }
    out.recipes.push({ title: c.title.trim(), listen: typeof c.listen === 'string' ? c.listen.trim() : '', set });
  }
  return { notes: out, rejected };
}

/** One engine's sheet: every param in its group, its words, range and sweet spot; recipes; the scope's shortcuts. */
export function buildEngineSheet(input: {
  id: string; title: string; subtitle?: string; about?: string;
  params: readonly ParamLike[]; notes?: EngineNotes | null; shortcuts?: readonly ShortcutLike[];
  cc?: (paramId: string) => number | undefined;
}): Sheet {
  const notes = input.notes ?? null;
  const groups = new Map<string, SheetRow[]>();
  for (const p of input.params) {
    const n = notes?.params[p.id];
    const sweet = n?.sweet ?? defaultSweet(p);
    const row: SheetRow = {
      id: p.id, label: p.label,
      words: n?.words ?? lexiconWords(p),
      range: fmtRange(p),
      sweet: sweet[0] === sweet[1] ? fmtValue(p, sweet[0]) : `${fmtValue(p, sweet[0])} to ${fmtValue(p, sweet[1])}`,
      source: n?.words ? 'notes' : 'lexicon',
      cc: input.cc?.(p.id),
    };
    groups.set(p.group, [...(groups.get(p.group) ?? []), row]);
  }
  return {
    id: input.id, title: input.title, subtitle: input.subtitle,
    overview: notes?.overview ?? input.about,
    groups: [...groups].map(([title, rows]) => ({ title, rows })),
    recipes: notes?.recipes ?? [],
    shortcuts: [...(input.shortcuts ?? [])],
    provenance: notes?.provenance,
  };
}

/** A sheet of shortcuts only (global, a page, the tracker), grouped by scope. */
export function buildShortcutSheet(id: string, title: string, commands: readonly ShortcutLike[], overview?: string): Sheet {
  const groups = new Map<string, SheetRow[]>();
  for (const c of commands) {
    const row: SheetRow = { id: c.id, label: c.label, words: c.description ?? '', range: c.keys ?? '', sweet: '', source: 'notes' };
    groups.set(c.scope, [...(groups.get(c.scope) ?? []), row]);
  }
  return { id, title, overview, groups: [...groups].map(([t, rows]) => ({ title: t, rows })), recipes: [], shortcuts: [...commands] };
}

/** Plain-text search inside a sheet (the dock's filter). */
export function filterSheet(s: Sheet, q: string): Sheet {
  const t = q.trim().toLowerCase();
  if (!t) return s;
  const hit = (r: SheetRow) => `${r.label} ${r.words} ${r.id}`.toLowerCase().includes(t);
  return { ...s, groups: s.groups.map((g) => ({ ...g, rows: g.title.toLowerCase().includes(t) ? g.rows : g.rows.filter(hit) })).filter((g) => g.rows.length) };
}
