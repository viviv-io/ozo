// beleb presets: each a full state with a one-line why. MASTER_PRESETS are for the demo master chain (balab):
// zero latency, gentle, off by default there.
import { type Band, type BelebState, DEFAULT_DYN, makeBand } from './design';

const band = (id: number, type: Band['type'], freq: number, gain: number, more: Partial<Band> = {}): Band => ({ ...makeBand(id, type, freq, gain), ...more });
const state = (bands: Band[], more: Partial<BelebState> = {}): BelebState => ({ version: 1, bands, mode: 'analog', autoGain: false, outDb: 0, ...more });

export interface BelebPreset { id: string; name: string; why: string; state: BelebState }

export const MASTER_PRESETS = {
  /** Master polish: a 25 Hz low cut, low-mids that dip only when they build up, and a little air. Zero latency. */
  polish: state([
    band(0, 'lowCut', 25, 0, { slope: 24 }),
    band(1, 'bell', 280, 0, { q: 0.9, dyn: { ...DEFAULT_DYN, on: true, threshold: -26, ratio: 3, range: -3, attack: 15, release: 180 } }),
    band(2, 'highShelf', 11000, 1.5, { q: 0.6 }),
  ]),
} as const;

export const PRESETS: readonly BelebPreset[] = [
  { id: 'flat', name: 'Flat', why: 'No bands: start here.', state: state([]) },
  { id: 'polish', name: 'Master polish', why: 'Rumble out, low-mid build-up tamed only when it happens, a touch of air.', state: MASTER_PRESETS.polish },
  {
    id: 'deess', name: 'Vocal de-ess', why: 'A narrow bell at 6.5 kHz that cuts only on the sibilants; the rest of the voice is untouched.',
    state: state([band(0, 'lowCut', 90, 0, { slope: 24 }), band(1, 'bell', 6500, 0, { q: 3, dyn: { ...DEFAULT_DYN, on: true, threshold: -32, ratio: 6, range: -9, attack: 1, release: 60 } })]),
  },
  {
    id: 'carve', name: 'Bass under the kick', why: 'The bass dips at 60 Hz only while the kick (the key input) hits: room for both without a pumping compressor.',
    state: state([band(0, 'bell', 60, 0, { q: 1.2, dyn: { ...DEFAULT_DYN, on: true, threshold: -36, ratio: 8, range: -8, attack: 2, release: 90, source: 'external' } })]),
  },
  {
    id: 'mud', name: 'Mud tamer', why: 'A wide dynamic dip at 350 Hz plus a steady small cut at 800 Hz on the mids only.',
    state: state([band(0, 'bell', 350, 0, { q: 0.8, dyn: { ...DEFAULT_DYN, on: true, threshold: -28, ratio: 3, range: -5, attack: 20, release: 200 } }), band(1, 'bell', 800, -1.5, { q: 1.4, place: 'mid' })]),
  },
  {
    id: 'wide', name: 'Wide and tidy', why: 'Side below 150 Hz cut (mono-safe lows), side air lifted, mid presence nudged.',
    state: state([band(0, 'lowCut', 150, 0, { slope: 24, place: 'side' }), band(1, 'highShelf', 8000, 3, { place: 'side' }), band(2, 'bell', 2500, 1, { q: 0.7, place: 'mid' })]),
  },
  {
    id: 'lift', name: 'Upward air', why: 'The top lifts only on loud bright moments: open choruses, calm verses.',
    state: state([band(0, 'highShelf', 9000, 0, { dyn: { ...DEFAULT_DYN, on: true, threshold: -34, ratio: 2, range: 4, attack: 30, release: 300 } })]),
  },
  {
    id: 'phone', name: 'Telephone', why: 'Band-limited and honky: a quick effect for intros and breakdowns.',
    state: state([band(0, 'lowCut', 400, 0, { slope: 48 }), band(1, 'highCut', 3200, 0, { slope: 48 }), band(2, 'bell', 1400, 6, { q: 1.5 })]),
  },
];
