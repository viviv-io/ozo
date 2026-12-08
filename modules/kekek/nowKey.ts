// The key and scale playing now, as one small typed source any page can publish to and any panel can follow. ozo fm
// (its page, or the embeddable engine behind the studio's Radio) publishes its key name ("B harmonic minor") as it
// changes; kekek, the jam keyboard pop, follows it and falls back to a key you pick by hand when nothing publishes.
// No React and no audio here, so tests run it in Bun. One shared state on globalThis, so every chunk sees the same one.

/** The same scales as ozo fm's composer (compose.ts MODES; a test keeps them equal). */
export const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  melodic: [0, 2, 3, 5, 7, 9, 11],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  locrian: [0, 1, 3, 5, 6, 8, 10],
} as const;
export type ScaleId = keyof typeof SCALES;
export const SCALE_IDS = Object.keys(SCALES) as ScaleId[];
/** The words fm's composer uses for each scale (compose.ts MODE_NAME). */
export const SCALE_NAME: Record<ScaleId, string> = { minor: 'minor', dorian: 'Dorian', phrygian: 'Phrygian', harmonic: 'harmonic minor', melodic: 'melodic minor', lydian: 'Lydian', mixolydian: 'Mixolydian', major: 'major', locrian: 'Locrian' };
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export interface Key {
  /** Pitch class of the tonic, 0..11 (C = 0). */
  tonic: number;
  scale: ScaleId;
}
export type KeyFrom = 'fm' | 'radio' | 'hand';
export interface NowKey extends Key {
  /** "B harmonic minor". */
  name: string;
  /** The scale's pitch classes, from the tonic. */
  pcs: number[];
  /** Who set it: ozo fm's page, the studio's radio, or the hand pick. */
  from: KeyFrom;
}

export const keyText = (k: Key): string => `${NOTE_NAMES[k.tonic]} ${SCALE_NAME[k.scale]}`;
export const keyPcs = (k: Key): number[] => SCALES[k.scale].map((s) => (s + k.tonic) % 12);

/** fm's key name ("B harmonic minor", "F# Dorian") as a key, or null when it isn't one. */
export function parseKeyText(text: string): Key | null {
  const m = /^\s*([A-G]#?)\s+(.+?)\s*$/.exec(text);
  if (!m) return null;
  const tonic = (NOTE_NAMES as readonly string[]).indexOf(m[1]!);
  const scale = SCALE_IDS.find((id) => SCALE_NAME[id].toLowerCase() === m[2]!.toLowerCase());
  return tonic < 0 || !scale ? null : { tonic, scale };
}

type Listener = (k: NowKey) => void;
interface State { live: { key: Key; from: Exclude<KeyFrom, 'hand'> } | null; hand: Key; subs: Set<Listener>; v: number }
const G = globalThis as unknown as { __ozoNowKey?: State };
const HAND_KEY = 'ozo.kekek.hand';
const readHand = (): Key => {
  try {
    const k = JSON.parse(globalThis.localStorage?.getItem(HAND_KEY) ?? 'null') as Key | null;
    if (k && Number.isInteger(k.tonic) && k.tonic >= 0 && k.tonic < 12 && k.scale in SCALES) return k;
  } catch { /* none saved */ }
  return { tonic: 9, scale: 'minor' };
};
const state: State = (G.__ozoNowKey ??= { live: null, hand: readHand(), subs: new Set(), v: 0 });

const current = (): NowKey => {
  const k = state.live?.key ?? state.hand;
  return { ...k, name: keyText(k), pcs: keyPcs(k), from: state.live?.from ?? 'hand' };
};
let cached: { v: number; k: NowKey } | null = null;
const bump = () => { state.v++; const k = nowKey.get(); for (const f of state.subs) f(k); };

export const nowKey = {
  /** The key now: what fm plays, else the hand pick. The same object until it changes (for useSyncExternalStore). */
  get(): NowKey { if (cached?.v !== state.v) cached = { v: state.v, k: current() }; return cached.k; },
  /** fm (or the radio) says what it plays: a key name such as "B harmonic minor", or null when it stops. */
  publish(from: 'fm' | 'radio', text: string | null): void {
    const k = text ? parseKeyText(text) : null;
    const was = state.live;
    if (!k) { if (was && was.from === from) { state.live = null; bump(); } return; }
    if (was && was.from === from && was.key.tonic === k.tonic && was.key.scale === k.scale) return;
    state.live = { key: k, from };
    bump();
  },
  /** The key you pick by hand, used whenever fm isn't playing (saved on this device). */
  setHand(k: Key): void {
    state.hand = { tonic: ((k.tonic % 12) + 12) % 12, scale: k.scale };
    try { globalThis.localStorage?.setItem(HAND_KEY, JSON.stringify(state.hand)); } catch { /* private mode */ }
    bump();
  },
  hand: (): Key => state.hand,
  /** Called with the key now, and on every change. Returns an unsubscribe. */
  subscribe(f: Listener): () => void { state.subs.add(f); return () => { state.subs.delete(f); }; },
  version: (): number => state.v,
};

// The host's AudioContext (fm's page or the studio radio), so kekek plays in the same context as the music when it can.
const H = globalThis as unknown as { __ozoJamHost?: AudioContext | null };
export const jamHost = {
  set(ctx: AudioContext | null): void { H.__ozoJamHost = ctx; },
  get(): AudioContext | null { return H.__ozoJamHost ?? null; },
};
