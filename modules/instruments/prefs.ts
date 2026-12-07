// What the player remembers on this machine (localStorage): the last engine, the preset and octave per engine, the
// layer and its balance, volume and the sustain switch. Read defensively: anything unknown falls back to a default.
import { INSTRUMENTS } from './registry';

export const PREFS_KEY = 'ozo:instruments:v1';

/** The pad section beside the keyboard: where it docks, whether it is folded, the base note and the computer-key map. */
export interface PadPrefs {
  position: 'above' | 'below' | 'right';
  collapsed: boolean;
  /** MIDI note of the bottom-left pad (36 is C1 in Live's naming, the GM kick). */
  base: number;
  /** Computer keys 1-4 / Q-R / A-F / Z-V play the pads (they take those keys from the keyboard). */
  keys: boolean;
}
export const defaultPads = (): PadPrefs => ({ position: 'below', collapsed: true, base: 36, keys: false });

export function loadPads(raw: unknown): PadPrefs {
  const d = defaultPads();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  return {
    position: r.position === 'above' || r.position === 'below' || r.position === 'right' ? r.position : d.position,
    collapsed: typeof r.collapsed === 'boolean' ? r.collapsed : d.collapsed,
    base: typeof r.base === 'number' && Number.isInteger(r.base) && r.base >= 12 && r.base <= 96 ? r.base : d.base,
    keys: r.keys === true,
  };
}

export interface InstrumentPrefs {
  /** The pad section (shared by the Instruments player and Keys). */
  pads: PadPrefs;
  engine: string;
  /** The second engine of a layer, or '' for none. */
  layer: string;
  balance: number;
  volume: number;
  sustain: boolean;
  /** Last preset per engine id. */
  presets: Record<string, string>;
  /** Computer-key octave per engine id (A plays C of it). */
  octaves: Record<string, number>;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const ids = () => new Set(INSTRUMENTS.map((i) => i.id));

export function defaultPrefs(): InstrumentPrefs {
  const first = INSTRUMENTS[0]!;
  return { engine: first.id, layer: '', balance: 0, volume: 0.7, sustain: false, presets: {}, octaves: {}, pads: defaultPads() };
}

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

export function loadPrefs(store: Store | null = typeof localStorage === 'undefined' ? null : localStorage): InstrumentPrefs {
  const d = defaultPrefs();
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(store?.getItem(PREFS_KEY) ?? '{}') ?? {}; } catch { /* a broken entry: start fresh */ }
  const known = ids();
  const engine = typeof raw.engine === 'string' && known.has(raw.engine) ? raw.engine : d.engine;
  const layer = typeof raw.layer === 'string' && known.has(raw.layer) && raw.layer !== engine ? raw.layer : '';
  const presets: Record<string, string> = {};
  if (raw.presets && typeof raw.presets === 'object') {
    for (const [k, v] of Object.entries(raw.presets as Record<string, unknown>)) if (known.has(k) && typeof v === 'string') presets[k] = v;
  }
  const octaves: Record<string, number> = {};
  if (raw.octaves && typeof raw.octaves === 'object') {
    for (const [k, v] of Object.entries(raw.octaves as Record<string, unknown>)) if (known.has(k) && typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 7) octaves[k] = v;
  }
  return {
    engine, layer, presets, octaves, pads: loadPads(raw.pads),
    balance: num(raw.balance, -1, 1, d.balance),
    volume: num(raw.volume, 0, 1, d.volume),
    sustain: raw.sustain === true,
  };
}

export function savePrefs(p: InstrumentPrefs, store: Store | null = typeof localStorage === 'undefined' ? null : localStorage): void {
  try { store?.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* storage full or blocked: not worth an error */ }
}
