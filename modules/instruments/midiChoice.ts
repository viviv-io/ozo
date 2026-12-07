// The MIDI input choice, remembered per machine (localStorage): whether MIDI was on, and which input (all of them,
// or one, kept by name and id). When the chosen input comes back (unplugged and plugged in, a new browser session
// that gives it a new id) it is picked again: by id first, then by name. Pure functions; the hook is useMidiChoice.
export const MIDI_CHOICE_KEY = 'ozo:midi:v1';

export interface MidiChoice {
  /** MIDI was switched on: ask again at load when the browser already allows it (no prompt). */
  listen: boolean;
  /** The chosen input, or null for every input. */
  device: { id: string; name: string } | null;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const local = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadMidiChoice(store: Store | null = local()): MidiChoice {
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(store?.getItem(MIDI_CHOICE_KEY) ?? '{}') ?? {}; } catch { /* broken entry */ }
  const d = raw.device as Record<string, unknown> | null | undefined;
  const device = d && typeof d.id === 'string' && typeof d.name === 'string' ? { id: d.id, name: d.name } : null;
  return { listen: raw.listen === true, device };
}

export function saveMidiChoice(c: MidiChoice, store: Store | null = local()): void {
  try { store?.setItem(MIDI_CHOICE_KEY, JSON.stringify(c)); } catch { /* blocked: a private window may refuse */ }
}

export interface SeenDevice { id: string; name: string; connected: boolean }

/** Which connected input the choice means now: 'all', the same id, the same name under a new id, or 'missing'. */
export function resolveMidiChoice(c: MidiChoice, devices: readonly SeenDevice[]): { id: string | null; how: 'all' | 'id' | 'name' | 'missing' } {
  if (!c.device) return { id: null, how: 'all' };
  const live = devices.filter((d) => d.connected);
  const byId = live.find((d) => d.id === c.device!.id);
  if (byId) return { id: byId.id, how: 'id' };
  const byName = live.find((d) => d.name === c.device!.name);
  if (byName) return { id: byName.id, how: 'name' };
  return { id: null, how: 'missing' };
}
