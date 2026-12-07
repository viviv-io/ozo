// ozo's one MIDI setting, kept per machine (localStorage): MIDI on or off, which inputs (every input, or chosen ones,
// each kept by id and name so it is found again under a new id), the channel (omni or 1 to 16), a transpose in
// semitones, and optional per-synth overrides (off by default). Every synth and engine page plays from it through
// midiHub.ts; nobody switches MIDI on per synth any more. Pure functions only; tested in midi.test.ts.
//
// Migration: the old per-page memory (`ozo:midi:v1`, from Instruments and the synth demos: whether MIDI was on and
// which input) becomes the first global setting when there is none yet. The old key is left as it was.
// Push 2: its ports belong to senes's Push 2 session (modules/push2), which steps aside when Live has the device; the
// global setting never listens to a Push port, so the two never fight and Live's use of it is never doubled.
import { MIDI_CHOICE_KEY } from '../instruments/midiChoice';

export const MIDI_SETTINGS_KEY = 'ozo:midi:global:v1';
export type MidiChannel = number | 'omni';
export interface MidiInputRef { id: string; name: string }
export interface MidiOverride { channel?: MidiChannel }
export interface MidiSettings {
  /** MIDI switched on: every synth page listens; at load it opens again by itself when the browser already allows it. */
  on: boolean;
  /** 'all' or the chosen inputs. */
  inputs: 'all' | MidiInputRef[];
  channel: MidiChannel;
  /** Semitones added to every note, -48 to 48 (an octave is 12). */
  transpose: number;
  /** Per synth (a scope such as 'instruments' or 'pipip'): its own channel. Empty by default. */
  overrides: Record<string, MidiOverride>;
}

export const DEFAULT_MIDI: MidiSettings = { on: false, inputs: 'all', channel: 'omni', transpose: 0, overrides: {} };

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const local = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

const channelOf = (v: unknown): MidiChannel => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 16 ? v : 'omni');
const refOf = (v: unknown): MidiInputRef | null => {
  const r = v as Record<string, unknown> | null;
  return r && typeof r.id === 'string' && typeof r.name === 'string' ? { id: r.id, name: r.name } : null;
};
export const clampTranspose = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.max(-48, Math.min(48, Math.round(n))) : 0);

/** Read whatever is saved, repairing bad values; never throws. */
export function normalizeMidi(raw: unknown): MidiSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const inputs = Array.isArray(r.inputs) ? r.inputs.map(refOf).filter((x): x is MidiInputRef => !!x) : 'all';
  const overrides: Record<string, MidiOverride> = {};
  if (r.overrides && typeof r.overrides === 'object') {
    for (const [k, v] of Object.entries(r.overrides as Record<string, unknown>)) {
      const c = (v as Record<string, unknown> | null)?.channel;
      if (c !== undefined) overrides[k] = { channel: channelOf(c) };
    }
  }
  return { on: r.on === true, inputs: Array.isArray(inputs) && inputs.length === 0 ? 'all' : inputs, channel: channelOf(r.channel), transpose: clampTranspose(r.transpose), overrides };
}

/** The saved setting; the first time, migrated from the old per-page memory. */
export function loadMidiSettings(store: Store | null = local()): MidiSettings {
  try {
    const now = store?.getItem(MIDI_SETTINGS_KEY);
    if (now) return normalizeMidi(JSON.parse(now));
    const old = store?.getItem(MIDI_CHOICE_KEY);
    if (old) {
      const o = JSON.parse(old) as Record<string, unknown>;
      const dev = refOf(o.device);
      const migrated: MidiSettings = { ...DEFAULT_MIDI, on: o.listen === true, inputs: dev ? [dev] : 'all' };
      saveMidiSettings(migrated, store);
      return migrated;
    }
  } catch { /* a broken entry: start fresh */ }
  return { ...DEFAULT_MIDI, overrides: {} };
}

export function saveMidiSettings(s: MidiSettings, store: Store | null = local()): void {
  try { store?.setItem(MIDI_SETTINGS_KEY, JSON.stringify(s)); } catch { /* a private window may refuse */ }
}

/** Push 2's ports belong to its own session in senes (modules/push2). */
export const isPushPort = (name: string): boolean => /\bpush\s*2\b|ableton push/i.test(name);

export interface SeenInput { id: string; name: string; connected: boolean }

/** Whether an input is one the setting listens to (by id, then by name for a new id). Push ports never are. */
export function inputChosen(s: MidiSettings, input: { id: string; name: string }): boolean {
  if (isPushPort(input.name)) return false;
  if (s.inputs === 'all') return true;
  return s.inputs.some((r) => r.id === input.id) || s.inputs.some((r) => r.name === input.name);
}

/** The connected inputs the setting hears now. */
export const heardInputs = (s: MidiSettings, devices: readonly SeenInput[]): SeenInput[] => devices.filter((d) => d.connected && inputChosen(s, d));

/** The channel a scope listens to: its override, or the global one. */
export const channelFor = (s: MidiSettings, scope?: string): MidiChannel => (scope && s.overrides[scope]?.channel !== undefined ? s.overrides[scope]!.channel! : s.channel);

/** Whether one message reaches a scope: MIDI on, a chosen input, a channel message on the right channel. */
export function accepts(s: MidiSettings, input: { id: string; name: string }, data: ArrayLike<number>, scope?: string): boolean {
  if (!s.on || !inputChosen(s, input)) return false;
  const status = data[0] ?? 0;
  if (status < 0x80 || status >= 0xf0) return false; // system messages (clock and the like) are not for synths
  const ch = channelFor(s, scope);
  return ch === 'omni' || (status & 0x0f) === ch - 1;
}

/** Note on and off, transposed; a key's note-off follows the note its note-on became, even if transpose moved since.
 *  Notes pushed outside 0..127 are dropped (both halves). */
export class Transposer {
  private held = new Map<string, number>();
  apply(data: Uint8Array, semis: number, inputId = ''): Uint8Array | null {
    const type = (data[0] ?? 0) & 0xf0;
    if (type !== 0x80 && type !== 0x90) return data;
    const key = `${inputId}|${data[0]! & 0x0f}|${data[1]}`;
    const isOn = type === 0x90 && (data[2] ?? 0) > 0;
    let note: number;
    if (isOn) { note = (data[1] ?? 0) + semis; if (note < 0 || note > 127) { this.held.set(key, -1); return null; } this.held.set(key, note); }
    else { note = this.held.get(key) ?? (data[1] ?? 0) + semis; this.held.delete(key); if (note < 0 || note > 127) return null; }
    if (note === data[1]) return data;
    const out = new Uint8Array(data); out[1] = note; return out;
  }
  clear(): void { this.held.clear(); }
}

/** Words for what the setting hears: "Arturia KeyStep", "KeyStep and MPK", "All inputs (2)". */
export function inputWords(s: MidiSettings, devices: readonly SeenInput[]): string {
  const heard = heardInputs(s, devices);
  if (s.inputs === 'all') return heard.length === 1 ? heard[0]!.name : `All inputs (${heard.length})`;
  if (heard.length <= 2) return heard.map((d) => d.name).join(' and ');
  return `${heard.length} inputs`;
}
