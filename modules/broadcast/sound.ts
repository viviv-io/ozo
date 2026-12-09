// The stream's sound (the stream cockpit, 8 Dec 2026): which instruments may play on the stream, how loud each layer
// is, and murum's nature bed under the music. One settings file for every stream page, like the blend: the Streams
// page writes it (POST /api/broadcast/sound), each stream page reads it and applies it at once. Pure data, tested.
import { defaultTune, MIX_LAYERS, type MixLayer, type StationTune } from '../ozo-fm/leadTune';
import { FM_ENGINES, type FmEngine } from '../ozo-fm/gate';
import { EMPTY_STATE, parseState, type BelebState } from '../eq/design';
import { parseRack, type RackState } from '../fx/rack';
import { LAYERS as MURUM_LAYERS, PRESETS as MURUM_PRESETS, type LayerId as MurumLayer } from '../synths/nature/params';

export { MIX_LAYERS, MURUM_LAYERS };
export type { MixLayer, MurumLayer };

/** Short pitched parts of the Generate engine that can be switched off on their own. */
export const GENERATE_PARTS = ['pluck', 'rim', 'chime', 'stab'] as const;
export type GeneratePart = (typeof GENERATE_PARTS)[number];

export interface LayerSound {
  /** False: the layer never plays on the stream. */
  on: boolean;
  /** 0..2, 1 is as mixed. */
  level: number;
}

export interface MurumSound {
  on: boolean;
  /** 0..1, its fader under the music. */
  level: number;
  /** A scene name from murum's presets, or null for the values below. */
  scene: string | null;
  /** 0..1 each: murum's pad (time of day, closeness, weather) and warmth. */
  time: number; near: number; weather: number; warmth: number;
  /** 0..1 each. */
  layers: Record<MurumLayer, number>;
}

/** Every synth engine that can sound on the stream, one mixer strip each (8 Dec 2026: "all the synth engines in a list
 *  and mixer"). The fm buses: pipip chip, wubuw acid bass (Sub37), tumut drums and breaks, the pads and leads by
 *  engine (humuh additive, wawaw three-osc, tabat wavetable, ziriz FM), sasas texture, vovov vocals, the atmosphere
 *  return; then murum under the music, the Generate engine's own voices, and kekek: the owner's jam keys on air. */
export const ENGINES = [
  { id: 'pipip', name: 'pipip', what: 'chip (NES pulses, triangle, noise)' },
  { id: 'wubuw', name: 'wubuw', what: 'acid bass (Sub37 meld)' },
  { id: 'tumut', name: 'tumut', what: 'drums' },
  { id: 'breaks', name: 'breaks', what: 'tumut breakbeats' },
  { id: 'humuh', name: 'humuh', what: 'additive pads and leads' },
  { id: 'wawaw', name: 'wawaw', what: 'three-osc pads and leads' },
  { id: 'tabat', name: 'tabat', what: 'wavetable pads and keys' },
  { id: 'ziriz', name: 'ziriz', what: 'FM leads (tine, bell, pluck, brass)' },
  { id: 'sasas', name: 'sasas', what: 'texture bed' },
  { id: 'vovov', name: 'vovov', what: 'vocals (chops and vowels)' },
  { id: 'atmosphere', name: 'atmosphere', what: 'cloud smear and long reverb return' },
  { id: 'murum', name: 'murum', what: 'nature bed' },
  { id: 'generate', name: 'Generate', what: "the Generate engine's own voices" },
  { id: 'kekek', name: 'kekek', what: 'your jam keys on air (wawaw, from the cockpit)' },
] as const;
/** A strip's level by default: 1 (as mixed), except the jam keys, which sit a little under the music. */
export const ENGINE_DEFAULT_LEVEL: Partial<Record<(typeof ENGINES)[number]['id'], number>> = { kekek: 0.7 };
export type EngineId = (typeof ENGINES)[number]['id'];

export interface EngineStrip {
  on: boolean;
  /** 0..2, 1 is as mixed. */
  level: number;
}

/** vovov on the stream: whether the vocal parts may play, and how. */
export interface VovovSound {
  /** How often a phrase gets a vocal part, 0..1 (0.5 is the engine's own chance). */
  amount: number;
  /** A vovov style id (modules/vox data.gen.ts styles) to force, or null for the genre's. */
  style: string | null;
}

/** Effect automation, EDM-style (8 Dec 2026: "build in automations for the effects on the instruments ... learning from
 *  how edm does automations and blending"): moves the engine plays on the sections, each switchable. */
export const AUTO_MOVES = [
  { id: 'filterBuild', name: 'Filter build', what: 'high-pass and low-pass sweeps into a drop, open on the downbeat' },
  { id: 'riser', name: 'Riser', what: 'noise/pitch riser and snare-roll lift over the last bars of a build' },
  { id: 'sidechain', name: 'Sidechain pump', what: 'pads, bass and texture duck on the kick' },
  { id: 'throws', name: 'Reverb and delay throws', what: 'a last note or word thrown into a long tail before a gap' },
  { id: 'wobble', name: 'Wobble', what: 'tempo-synced LFO on the bass filter (dubstep, riddim)' },
  { id: 'breakdown', name: 'Breakdown fade', what: 'drums out, pads opened and widened, then back in' },
  { id: 'rides', name: 'Long rides', what: 'slow filter, send and width rides across a whole section' },
  { id: 'transitions', name: 'Blend transitions', what: 'EQ swaps and filter fades when the blend changes genre (DJ-style)' },
] as const;
export type AutoMove = (typeof AUTO_MOVES)[number]['id'];

export interface AutomationSound {
  on: boolean;
  /** 0..1: how deep the moves go (0.5 = as designed). */
  amount: number;
  moves: Record<AutoMove, boolean>;
}

/** The most effects one strip carries. */
export const FX_MAX_SLOTS = 8;
/** The strips whose effects run on the stream (the strips with their own EQ there: fm's own-bus engines, Generate and
 *  murum). Other strips get a + once the stream page gives them a bus of their own. */
export const FX_STRIPS: readonly EngineId[] = ['pipip', 'wubuw', 'tumut', 'breaks', 'sasas', 'vovov', 'generate', 'murum'];
/** A bus that can hold a kerek rack: every FX strip, plus the master stream bus (after master EQ, before the limiter). */
export type FxBus = EngineId | 'master';

/** Fixed MIDI-style role slots on the mixer (8 Dec 2026: leads / chords / drums / texture as channels; drag a strip
 *  into a slot to choose which instrument plays that role). Prefer the bottom rail under the strips. */
export const MIDI_ROLES = [
  { id: 'lead', label: 'Lead', line: 'melody on top', midi: 1 },
  { id: 'chords', label: 'Chords', line: 'pads and harmony', midi: 2 },
  { id: 'arps', label: 'Arps', line: 'steady blip', midi: 3 },
  { id: 'bass', label: 'Bass', line: 'low line', midi: 4 },
  { id: 'drums', label: 'Drums', line: 'kit', midi: 5 },
  { id: 'breaks', label: 'Breaks', line: 'breakbeats', midi: 6 },
  { id: 'texture', label: 'Texture', line: 'bed and air', midi: 7 },
  { id: 'vocals', label: 'Vocals', line: 'chops and vowels', midi: 8 },
  { id: 'atmosphere', label: 'Atmosphere', line: 'smear return', midi: 9 },
  { id: 'nature', label: 'Nature', line: 'murum bed', midi: 10 },
  { id: 'chip', label: 'Chip', line: 'pipip pulses', midi: 11 },
  { id: 'jam', label: 'Jam', line: 'your keys on air', midi: 12 },
  { id: 'generate', label: 'Generate', line: 'Generate voices', midi: 13 },
] as const;
export type MidiRole = (typeof MIDI_ROLES)[number]['id'];

/** Default instrument on each role slot (the engine that most often plays it). */
export const DEFAULT_ROLE_ENGINE: Record<MidiRole, EngineId> = {
  lead: 'ziriz',
  chords: 'humuh',
  arps: 'pipip',
  bass: 'wubuw',
  drums: 'tumut',
  breaks: 'breaks',
  texture: 'sasas',
  vocals: 'vovov',
  atmosphere: 'atmosphere',
  nature: 'murum',
  chip: 'pipip',
  jam: 'kekek',
  generate: 'generate',
};

/** Engines that can honestly play a role (others may still be parked on the slot for layout). */
export const ROLE_ENGINES: Record<MidiRole, readonly EngineId[]> = {
  lead: ['ziriz', 'wawaw', 'humuh', 'tabat', 'pipip'],
  chords: ['humuh', 'wawaw', 'tabat'],
  arps: ['pipip', 'ziriz', 'wawaw', 'humuh', 'tabat'],
  bass: ['wubuw'],
  drums: ['tumut'],
  breaks: ['breaks'],
  texture: ['sasas'],
  vocals: ['vovov'],
  atmosphere: ['atmosphere'],
  nature: ['murum'],
  chip: ['pipip'],
  jam: ['kekek'],
  generate: ['generate'],
};

/** A default lead voice when the Lead slot is assigned to that strip (`pipip` / null = genre or chip). */
export const ROLE_LEAD_VOICE: Partial<Record<EngineId, string | null>> = {
  ziriz: 'ziriz-tine',
  wawaw: 'wawaw-pluck',
  humuh: 'humuh-hollow',
  tabat: 'tabat-keys',
  pipip: 'pipip',
};

export interface StreamSound {
  /** beleb, ozo's dynamic EQ (modules/eq), on the stream's master before the limiter; and optionally one per engine
   *  strip (absent = no EQ on that strip). 8 Dec 2026: "give me that new eq we have in ozo as well". */
  eq: { master: BelebState; strips: Partial<Record<EngineId, BelebState>> };
  /** Effects per bus (8 Dec 2026: "give me a plus here so I can attach multiple effects directly to an
   *  instrument"; later: master bus FX after master EQ). A kerek rack (modules/fx). Absent = no effects on that bus. */
  fx: Partial<Record<FxBus, RackState>>;
  automation: AutomationSound;
  /** The mixer: one strip per engine. An off strip makes no sound and starts no voices. */
  engines: Record<EngineId, EngineStrip>;
  /** Which instrument strip plays each MIDI role slot (fixed channels under the mixer). */
  roles: Record<MidiRole, EngineId>;
  vovov: VovovSound;
  /** Each fm layer (lead, arps, bass, pad, drums): whether it plays and how loud. */
  layers: Record<MixLayer, LayerSound>;
  /** A lead voice id to force (leadPick's), 'pipip' for the chip, null to let the genre pick. */
  lead: string | null;
  /** Lead voice ids that may never be picked on the stream. */
  leadBlocked: string[];
  /** The Generate engine's short pitched parts. */
  generate: Record<GeneratePart, boolean>;
  murum: MurumSound;
}

export const defaultMurum = (): MurumSound => ({
  on: false, level: 0.35, scene: null, time: 0.1, near: 0.55, weather: 0.1, warmth: 0.5,
  layers: { water: 0.6, birds: 0.6, insects: 0.5, fire: 0, wind: 0.3, thunder: 0.5 },
});

/** Fewer instruments by default: the arps (the steady blip on nearly every station) are off and the lead sits lower. */
export const defaultSound = (): StreamSound => ({
  eq: { master: { ...EMPTY_STATE, bands: [] }, strips: {} },
  fx: {},
  automation: { on: true, amount: 0.5, moves: Object.fromEntries(AUTO_MOVES.map((m) => [m.id, true])) as Record<AutoMove, boolean> },
  engines: Object.fromEntries(ENGINES.map((e) => [e.id, { on: true, level: ENGINE_DEFAULT_LEVEL[e.id] ?? 1 }])) as Record<EngineId, EngineStrip>,
  roles: { ...DEFAULT_ROLE_ENGINE },
  vovov: { amount: 0.5, style: null },
  layers: {
    lead: { on: true, level: 0.8 },
    arps: { on: false, level: 0.6 },
    bass: { on: true, level: 1 },
    pad: { on: true, level: 1 },
    drums: { on: true, level: 1 },
  },
  lead: null,
  leadBlocked: [],
  generate: { pluck: true, rim: false, chime: true, stab: true },
  murum: defaultMurum(),
});

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Sound read defensively from saved JSON or a POST body (missing or bad fields take the default). */
export function readSound(raw: unknown): StreamSound {
  const d = defaultSound();
  const r = obj(raw);
  const layers = { ...d.layers };
  for (const l of MIX_LAYERS) {
    const x = obj(obj(r.layers)[l]);
    layers[l] = { on: bool(x.on, d.layers[l].on), level: num(x.level, 0, 2, d.layers[l].level) };
  }
  const generate = { ...d.generate };
  for (const p of GENERATE_PARTS) generate[p] = bool(obj(r.generate)[p], d.generate[p]);
  const m = obj(r.murum);
  const ml = obj(m.layers);
  const murum: MurumSound = {
    on: bool(m.on, d.murum.on),
    level: num(m.level, 0, 1, d.murum.level),
    scene: typeof m.scene === 'string' && m.scene ? m.scene : null,
    time: num(m.time, 0, 1, d.murum.time), near: num(m.near, 0, 1, d.murum.near),
    weather: num(m.weather, 0, 1, d.murum.weather), warmth: num(m.warmth, 0, 1, d.murum.warmth),
    layers: Object.fromEntries(MURUM_LAYERS.map((l) => [l, num(ml[l], 0, 1, d.murum.layers[l])])) as Record<MurumLayer, number>,
  };
  const engines = { ...d.engines };
  for (const { id } of ENGINES) {
    const x = obj(obj(r.engines)[id]);
    engines[id] = { on: bool(x.on, d.engines[id].on), level: num(x.level, 0, 2, d.engines[id].level) };
  }
  const roles = { ...d.roles };
  const rawRoles = obj(r.roles);
  for (const { id } of MIDI_ROLES) {
    const v = rawRoles[id];
    if (typeof v === 'string' && ENGINES.some((e) => e.id === v)) roles[id] = v as EngineId;
  }
  const v = obj(r.vovov);
  const a = obj(r.automation);
  const moves = { ...d.automation.moves };
  for (const { id } of AUTO_MOVES) moves[id] = bool(obj(a.moves)[id], d.automation.moves[id]);
  const e = obj(r.eq);
  const strips: Partial<Record<EngineId, BelebState>> = {};
  for (const { id } of ENGINES) if (obj(e.strips)[id] !== undefined && obj(e.strips)[id] !== null) strips[id] = parseState(obj(e.strips)[id]);
  const fx: Partial<Record<FxBus, RackState>> = {};
  const takeFx = (id: FxBus) => { const v = obj(r.fx)[id]; if (v === undefined || v === null) return; try { const rack = parseRack(v); if (rack.slots.length) fx[id] = { ...rack, slots: rack.slots.slice(0, FX_MAX_SLOTS) }; } catch { /* not a rack: dropped */ } };
  for (const { id } of ENGINES) takeFx(id);
  takeFx('master');
  return {
    eq: { master: e.master === undefined || e.master === null ? d.eq.master : parseState(e.master), strips },
    fx,
    automation: { on: bool(a.on, d.automation.on), amount: num(a.amount, 0, 1, d.automation.amount), moves },
    engines,
    roles,
    vovov: { amount: num(v.amount, 0, 1, d.vovov.amount), style: typeof v.style === 'string' && v.style ? v.style : null },
    layers,
    lead: typeof r.lead === 'string' && r.lead ? r.lead : null,
    leadBlocked: Array.isArray(r.leadBlocked) ? [...new Set(r.leadBlocked.filter((x): x is string => typeof x === 'string' && !!x))] : [],
    generate,
    murum,
  };
}

/** A partial change merged onto the current sound (the cockpit sends only what moved). */
export function mergeSound(cur: StreamSound, patch: unknown): StreamSound {
  const p = obj(patch);
  const pl = obj(p.layers);
  const pm = obj(p.murum);
  return readSound({
    ...cur, ...p,
    // An EQ is replaced whole (a band list is not merged); a strip set to null loses its EQ.
    eq: { master: obj(p.eq).master ?? cur.eq.master, strips: Object.fromEntries(Object.entries({ ...cur.eq.strips, ...obj(obj(p.eq).strips) }).filter(([, v]) => v !== null)) },
    // A strip's effects are replaced whole (the chain's order matters); a strip set to null loses its effects.
    fx: Object.fromEntries(Object.entries({ ...cur.fx, ...obj(p.fx) }).filter(([, v]) => v !== null)),
    automation: { ...cur.automation, ...obj(p.automation), moves: { ...cur.automation.moves, ...obj(obj(p.automation).moves) } },
    engines: Object.fromEntries(ENGINES.map(({ id }) => [id, { ...cur.engines[id], ...obj(obj(p.engines)[id]) }])),
    roles: (() => {
      const next = { ...cur.roles };
      const pr = obj(p.roles);
      for (const { id } of MIDI_ROLES) {
        const v = pr[id];
        if (typeof v === 'string' && ENGINES.some((e) => e.id === v)) next[id] = v as EngineId;
      }
      return next;
    })(),
    vovov: { ...cur.vovov, ...obj(p.vovov) },
    layers: Object.fromEntries(MIX_LAYERS.map((l) => [l, { ...cur.layers[l], ...obj(pl[l]) }])),
    generate: { ...cur.generate, ...obj(p.generate) },
    murum: { ...cur.murum, ...pm, layers: { ...cur.murum.layers, ...obj(pm.layers) } },
  });
}

/** "This sounds good" (8 Dec 2026: "when things are good I can hit a button so it learns from that ... in the future,
 *  per station"): a snapshot of the mix with what was playing, kept in data/broadcast/sound-likes.json. For now the
 *  likes are only kept and listed; later they seed a per-station mix (the context says which station and genre). */
export interface SoundLike {
  id: string;
  /** ISO time. */
  at: string;
  sound: StreamSound;
  context: { station: string | null; genre: string | null; engine: 'fm' | 'generate' | null; look: string | null; stream: string | null };
  note: string;
}

/** A like read defensively from saved JSON (null when unusable). */
export function readLike(raw: unknown): SoundLike | null {
  const r = obj(raw);
  if (typeof r.id !== 'string' || typeof r.at !== 'string') return null;
  const c = obj(r.context);
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const engine = c.engine === 'fm' || c.engine === 'generate' ? c.engine : null;
  return { id: r.id, at: r.at, sound: readSound(r.sound), context: { station: str(c.station), genre: str(c.genre), engine, look: str(c.look), stream: str(c.stream) }, note: typeof r.note === 'string' ? r.note : '' };
}

/** The likes for one station or genre, newest first (what a future per-station mix learns from). */
export const likesFor = (likes: readonly SoundLike[], key: { station?: string; genre?: string }): SoundLike[] =>
  likes.filter((l) => (key.station ? l.context.station === key.station : true) && (key.genre ? l.context.genre === key.genre : true)).sort((a, b) => b.at.localeCompare(a.at));

/** An engine strip's gain (0 when off). murum's strip multiplies its own level. */
export const engineGain = (s: StreamSound, id: EngineId): number => (s.engines[id].on ? s.engines[id].level : 0);

/** The fm engine's per-layer mix for this sound: an off layer is 0. */
export function fmMix(s: StreamSound): Record<MixLayer, number> {
  return Object.fromEntries(MIX_LAYERS.map((l) => [l, s.layers[l].on ? s.layers[l].level : 0])) as Record<MixLayer, number>;
}

/** The fm engine's tune for this sound (FmRadio.setTune): the mix (an off layer is 0, which the engine gates to no
 *  notes at all), the forced lead unless it is blocked, and every blocked voice dropped from the genre pools
 *  ('pipip' blocked: chip genres pick from their pool too). */
export function stationTune(s: StreamSound): StationTune {
  const blocked = new Set(s.leadBlocked);
  return {
    ...defaultTune(),
    lead: s.lead && !blocked.has(s.lead) ? s.lead : null,
    mix: fmMix(s),
    voices: Object.fromEntries([...blocked].map((id) => [id, { note: '', verdict: 'drop' as const }])),
  };
}

/** The fm engine's strips for this sound (FmRadio.setEngines): each fm engine's gain, 0 when off. */
export function fmEngineLevels(s: StreamSound): Record<FmEngine, number> {
  return Object.fromEntries(FM_ENGINES.map((e) => [e, engineGain(s, e)])) as Record<FmEngine, number>;
}

/** Pad engines the Chords MIDI role can force onto the sounding phrase (humuh / wawaw / tabat). */
export type RolePadEngine = 'humuh' | 'wawaw' | 'tabat';
/** The Chords role’s instrument when it is a pad engine; null leaves the composer’s padEngine. */
export function rolePadEngine(s: StreamSound): RolePadEngine | null {
  const e = s.roles.chords;
  return e === 'humuh' || e === 'wawaw' || e === 'tabat' ? e : null;
}

/** The scene names murum knows (its presets), for the cockpit's list. */
export const MURUM_SCENES: readonly string[] = MURUM_PRESETS.map((p) => p.name);

/** murum's params for this sound: a named scene sets its preset's values, else the pad and layer levels here; its
 *  fader is out.level. */
export function murumParams(m: MurumSound): Record<string, number> {
  const preset = m.scene ? MURUM_PRESETS.find((p) => p.name === m.scene) : undefined;
  if (preset) return { ...preset.values, 'out.level': m.level };
  return {
    'scene.time': m.time, 'scene.near': m.near, 'scene.weather': m.weather, 'scene.warmth': m.warmth,
    ...Object.fromEntries(MURUM_LAYERS.map((l) => [`${l}.level`, m.layers[l]])),
    'out.level': m.level,
  };
}

/** Whether two sounds are the same (the stream page applies a sound only when it changed). */
export const sameSound = (a: StreamSound | null, b: StreamSound | null): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Patch when parking an instrument strip on a MIDI role slot: roles map, engine on, and Lead slot forces a lead voice. */
export function assignRolePatch(role: MidiRole, engine: EngineId): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    roles: { [role]: engine },
    engines: { [engine]: { on: true } },
  };
  if (role === 'lead' && Object.prototype.hasOwnProperty.call(ROLE_LEAD_VOICE, engine)) {
    patch.lead = ROLE_LEAD_VOICE[engine] ?? null;
  }
  return patch;
}

/** Swap MIDI roles between two strips (strip name → typeahead reassign): every job on `from` moves to `to`, and
 *  every job on `to` moves back onto `from`. Turns both on. Lead gets a default voice when that slot lands on a strip
 *  with one. If `from` currently owns nothing, claim the roles that default to `from` onto `to` so the click still
 *  commits a swap instead of only focusing the pick. */
export function handoffRolesPatch(s: StreamSound, from: EngineId, to: EngineId): Record<string, unknown> {
  if (from === to) return {};
  const roles: Partial<Record<MidiRole, EngineId>> = {};
  let leadOn: EngineId | null = null;
  let fromHad = false;
  for (const { id } of MIDI_ROLES) {
    if (s.roles[id] !== from) continue;
    fromHad = true;
    roles[id] = to;
    if (id === 'lead') leadOn = to;
  }
  if (fromHad) {
    for (const { id } of MIDI_ROLES) {
      if (s.roles[id] !== to) continue;
      roles[id] = from;
      if (id === 'lead') leadOn = from;
    }
  } else {
    // Nothing parked on `from` — claim its default jobs onto `to` (not a focus-only engines.on).
    for (const { id } of MIDI_ROLES) {
      if (DEFAULT_ROLE_ENGINE[id] !== from) continue;
      roles[id] = to;
      if (id === 'lead') leadOn = to;
    }
  }
  if (!Object.keys(roles).length) {
    return { engines: { [from]: { on: true }, [to]: { on: true } } };
  }
  const patch: Record<string, unknown> = {
    roles,
    engines: { [from]: { on: true }, [to]: { on: true } },
  };
  if (leadOn && Object.prototype.hasOwnProperty.call(ROLE_LEAD_VOICE, leadOn)) {
    patch.lead = ROLE_LEAD_VOICE[leadOn] ?? null;
  }
  return patch;
}
