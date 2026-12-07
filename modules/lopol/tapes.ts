// lopol's tapes, pure (no Web Audio, no storage): the four tape formats and their character, and the shelf of up to 8
// tapes (named, loaded or ejected, made new, erased). Erase moves a tape to Rejected, where it stays and can be put
// back; nothing is ever deleted. The audio of a tape lives in IndexedDB (store.ts); this file only keeps the list.
//
// A format's character is a kerek rack (modules/fx) on lopol's bus, built from ozo's own effects: drive (Tape mode
// for saturation), bbd (a very short, fully wet bucket-brigade line whose clock wobble is the wow), crush (bits and
// rate for the digital one) and a gentle filter for bandwidth. The ideas come from tape and mini-disc machines; the
// sounds and the settings are ours.
import type { RackState } from '../fx/rack';

export type TapeFormatId = 'clean' | 'warm4' | 'worn' | 'digital';

export interface TapeFormat {
  id: TapeFormatId;
  name: string;
  /** One line, plain words. */
  line: string;
  rack: RackState;
}

export const TAPE_FORMATS: readonly TapeFormat[] = [
  { id: 'clean', name: 'Clean', line: 'Straight through: the loop as you played it.', rack: { version: 1, slots: [] } },
  {
    id: 'warm4', name: 'Warm 4-track', line: 'Soft tape saturation, a little roll-off and a slow, gentle wow.',
    rack: { version: 1, slots: [
      { id: 'sat', type: 'drive', on: true, mix: 1, params: { mode: 1, drive: 9, tone: -0.25, autoGain: 1 } },
      { id: 'wow', type: 'bbd', on: true, mix: 1, params: { time: 3, feedback: 0, modRate: 0.55, modDepth: 0.08, modShape: 1, age: 0.25, noise: 0.08, stages: 3 } },
      { id: 'bw', type: 'filter', on: true, mix: 1, params: { type: 0, cutoff: 12000, resonance: 0.05 } },
    ] },
  },
  {
    id: 'worn', name: 'Worn porta', line: 'Pushed tape, dull highs, hiss in the line and a seasick wobble.',
    rack: { version: 1, outDb: -1.5, slots: [
      { id: 'sat', type: 'drive', on: true, mix: 1, params: { mode: 1, drive: 15, tone: -0.55, bias: 0.15, autoGain: 1 } },
      { id: 'wow', type: 'bbd', on: true, mix: 1, params: { time: 5, feedback: 0, modRate: 0.9, modDepth: 0.3, modShape: 1, age: 0.7, noise: 0.45, stages: 2 } },
      { id: 'bw', type: 'filter', on: true, mix: 1, params: { type: 0, cutoff: 6500, resonance: 0.1 } },
    ] },
  },
  {
    id: 'digital', name: 'Digital mini-disc', line: 'Clean but small: fewer bits, a lower rate, a glassy top.',
    rack: { version: 1, slots: [
      { id: 'bits', type: 'crush', on: true, mix: 1, params: { bits: 12, rate: 22050, antiAlias: 1, dither: 1 } },
    ] },
  },
];

export const formatById = (id: string): TapeFormat => TAPE_FORMATS.find((f) => f.id === id) ?? TAPE_FORMATS[0]!;

export const MAX_TAPES = 8;

export interface Tape {
  id: string;
  name: string;
  format: TapeFormatId;
  createdAt: number;
  /** Erased: on the Rejected shelf (kept, never deleted). */
  rejected?: boolean;
  rejectedAt?: number;
  /** Tracks with audio on the tape, and the tempo it was made at (free master or transport). */
  tracks?: number[];
  bpm?: number | null;
  savedAt?: number;
}

export interface Shelf { tapes: Tape[]; loaded: string | null }

const ID = /^[\w-]{1,40}$/;
const FORMAT_IDS = new Set(TAPE_FORMATS.map((f) => f.id));

export function newTape(id: string, format: TapeFormatId = 'clean', createdAt = Date.now(), name?: string): Tape {
  return { id, name: name ?? `Tape ${id.slice(-3)}`, format, createdAt };
}

export const shelf = {
  empty: (): Shelf => ({ tapes: [], loaded: null }),
  /** Tapes in the deck's rack (not rejected), oldest first. */
  live: (s: Shelf): Tape[] => s.tapes.filter((t) => !t.rejected),
  rejected: (s: Shelf): Tape[] => s.tapes.filter((t) => t.rejected),
  /** Add a tape; refused (unchanged) when 8 are already live. */
  add(s: Shelf, t: Tape): Shelf { return shelf.live(s).length >= MAX_TAPES ? s : { ...s, tapes: [...s.tapes, t] }; },
  rename(s: Shelf, id: string, name: string): Shelf {
    const n = name.replace(/\s+/g, ' ').trim().slice(0, 40);
    return n ? { ...s, tapes: s.tapes.map((t) => (t.id === id ? { ...t, name: n } : t)) } : s;
  },
  setFormat(s: Shelf, id: string, format: TapeFormatId): Shelf { return { ...s, tapes: s.tapes.map((t) => (t.id === id ? { ...t, format } : t)) }; },
  update(s: Shelf, id: string, p: Partial<Tape>): Shelf { return { ...s, tapes: s.tapes.map((t) => (t.id === id ? { ...t, ...p, id: t.id } : t)) }; },
  load(s: Shelf, id: string): Shelf { return s.tapes.some((t) => t.id === id && !t.rejected) ? { ...s, loaded: id } : s; },
  eject(s: Shelf): Shelf { return { ...s, loaded: null }; },
  /** Erase: to the Rejected shelf, ejected if it was in the deck. Never deleted. */
  erase(s: Shelf, id: string, at = Date.now()): Shelf {
    return { loaded: s.loaded === id ? null : s.loaded, tapes: s.tapes.map((t) => (t.id === id ? { ...t, rejected: true, rejectedAt: at } : t)) };
  },
  /** Back from Rejected, while there is room. */
  restore(s: Shelf, id: string): Shelf {
    if (shelf.live(s).length >= MAX_TAPES) return s;
    return { ...s, tapes: s.tapes.map((t) => (t.id === id ? { ...t, rejected: false, rejectedAt: undefined } : t)) };
  },
  /** Read a saved shelf defensively. */
  parse(raw: unknown): Shelf {
    const r = (raw && typeof raw === 'object' ? raw : {}) as { tapes?: unknown; loaded?: unknown };
    const tapes: Tape[] = [];
    for (const v of Array.isArray(r.tapes) ? r.tapes.slice(0, 200) : []) {
      const t = v as Record<string, unknown>;
      if (!t || typeof t.id !== 'string' || !ID.test(t.id) || typeof t.name !== 'string') continue;
      tapes.push({
        id: t.id, name: t.name.slice(0, 40), format: FORMAT_IDS.has(t.format as TapeFormatId) ? (t.format as TapeFormatId) : 'clean',
        createdAt: Number(t.createdAt) || 0, ...(t.rejected === true ? { rejected: true, rejectedAt: Number(t.rejectedAt) || 0 } : {}),
        ...(Array.isArray(t.tracks) ? { tracks: t.tracks.filter((x): x is number => Number.isInteger(x) && x >= 0 && x < 8) } : {}),
        ...(typeof t.bpm === 'number' ? { bpm: t.bpm } : {}), ...(typeof t.savedAt === 'number' ? { savedAt: t.savedAt } : {}),
      });
    }
    const loaded = typeof r.loaded === 'string' && tapes.some((t) => t.id === r.loaded && !t.rejected) ? r.loaded : null;
    return { tapes, loaded };
  },
};
