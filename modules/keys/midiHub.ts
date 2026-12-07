// The page's one MIDI input (input only: nothing is ever sent to a device). It holds the global MIDI setting
// (midiSettings.ts), opens Web MIDI once, and hands every synth page the messages the setting lets through,
// transposed. When the setting is on it opens again by itself at load if the browser already allows MIDI (no prompt).
// Lives on globalThis so hot updates and page switches keep one listener. Push 2's ports are left to modules/push2.
import {
  type MidiSettings, type SeenInput, Transposer, accepts, heardInputs, inputChosen, loadMidiSettings, saveMidiSettings,
} from './midiSettings';

export type MidiState = 'unsupported' | 'off' | 'asking' | 'denied' | 'on';
export interface MidiDevice { id: string; name: string; manufacturer: string; connected: boolean; last: number }
export interface MidiSnapshot {
  settings: MidiSettings;
  /** on = listening; off = switched off (or on, but waiting for a press because the browser would ask). */
  state: MidiState;
  devices: MidiDevice[];
  /** performance.now() of the last note-on the setting let through (the chip's activity dot). */
  lastNote: number;
  error?: string;
}
type Listener = (data: Uint8Array, input: { id: string; name: string }) => void;
interface Sub { fn: Listener; scope?: string; tx: Transposer }
interface InputLike extends EventTarget { id: string; name?: string | null; manufacturer?: string | null; state?: string }
interface AccessLike { inputs: Map<string, InputLike> | { forEach(f: (i: InputLike) => void): void }; onstatechange: ((e: Event) => void) | null }

export const midiSupported = (): boolean => typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';

async function midiPermission(): Promise<PermissionState | 'unknown'> {
  try { return (await navigator.permissions.query({ name: 'midi' as PermissionName })).state; } catch { return 'unknown'; }
}

export class MidiHub {
  private snap: MidiSnapshot;
  private subs = new Set<Sub>();
  private watchers = new Set<() => void>();
  private access: AccessLike | null = null;
  private hooked = new Map<string, InputLike>();
  private last = new Map<string, number>();
  private booted = false;
  /** Inputs connected at the last look, and whether there was a first look (what is there at start is no "connect"). */
  private present = new Set<string>();
  private primed = false;
  private connects = new Set<(d: MidiDevice) => void>();

  constructor(private readonly request: ((o: { sysex: boolean }) => Promise<AccessLike>) | null, settings: MidiSettings = loadMidiSettings()) {
    this.snap = { settings, state: request ? 'off' : 'unsupported', devices: [], lastNote: 0 };
  }

  get = (): MidiSnapshot => this.snap;
  watch = (fn: () => void): (() => void) => { this.watchers.add(fn); this.boot(); return () => { this.watchers.delete(fn); }; };
  private set(p: Partial<MidiSnapshot>) { this.snap = { ...this.snap, ...p }; for (const w of [...this.watchers]) w(); }

  /** Hear messages for one synth (scope picks up its override, if any). */
  listen(fn: Listener, scope?: string): () => void {
    const sub: Sub = { fn, scope, tx: new Transposer() };
    this.subs.add(sub); this.boot();
    return () => { this.subs.delete(sub); };
  }

  /** First use: the setting was on, so open again if that won't show a prompt. */
  boot(): void {
    if (this.booted || !this.request) return;
    this.booted = true;
    if (!this.snap.settings.on) return;
    void midiPermission().then((p) => { if (p === 'granted' && this.snap.settings.on && !this.access) void this.open(); });
  }

  /** Switch MIDI on for every synth (the browser may ask once). */
  async enable(): Promise<void> {
    this.update({ on: true });
    if (!this.access) await this.open();
    else this.refresh();
  }
  disable(): void { this.update({ on: false }); for (const s of this.subs) s.tx.clear(); this.set({ state: this.request ? 'off' : 'unsupported' }); }

  update(p: Partial<MidiSettings>): void {
    const settings = { ...this.snap.settings, ...p };
    saveMidiSettings(settings);
    this.set({ settings, state: settings.on && this.access ? 'on' : this.snap.state === 'on' ? 'off' : this.snap.state });
  }
  setOverride(scope: string, channel: MidiSettings['channel'] | null): void {
    const overrides = { ...this.snap.settings.overrides };
    if (channel === null) delete overrides[scope]; else overrides[scope] = { channel };
    this.update({ overrides });
  }

  private async open(): Promise<void> {
    if (!this.request) return;
    this.set({ state: 'asking' });
    try {
      const a = await this.request({ sysex: false });
      this.access = a;
      a.onstatechange = () => this.refresh();
      this.refresh();
    } catch (err) {
      this.set({ state: 'denied', error: String((err as Error)?.message ?? err) });
    }
  }

  private onMessage = (e: Event) => {
    const m = e as MIDIMessageEvent; const t = e.currentTarget as InputLike | null;
    if (!m.data || !t) return;
    const input = { id: t.id, name: t.name?.trim() || 'MIDI input' };
    const now = performance.now();
    this.last.set(input.id, now);
    const s = this.snap.settings;
    let noted = false;
    for (const sub of [...this.subs]) {
      if (!accepts(s, input, m.data, sub.scope)) continue;
      const out = sub.tx.apply(m.data, s.transpose, input.id);
      if (!out) continue;
      if ((out[0]! & 0xf0) === 0x90 && (out[2] ?? 0) > 0) noted = true;
      try { sub.fn(out, input); } catch (err) { console.error('MIDI listener', err); }
    }
    if (!noted && accepts(s, input, m.data) && (m.data[0]! & 0xf0) === 0x90 && (m.data[2] ?? 0) > 0) noted = true;
    if (noted) this.set({ lastNote: now });
  };

  private refresh(): void {
    const a = this.access; if (!a) return;
    const devices: MidiDevice[] = []; const seen = new Set<string>();
    a.inputs.forEach((input: InputLike) => {
      const connected = input.state !== 'disconnected';
      const name = input.name?.trim() || 'MIDI input';
      seen.add(input.id);
      if (connected && !this.hooked.has(input.id) && inputChosenAny(name)) { input.addEventListener('midimessage', this.onMessage); this.hooked.set(input.id, input); }
      devices.push({ id: input.id, name, manufacturer: input.manufacturer?.trim() || '', connected, last: this.last.get(input.id) ?? 0 });
    });
    for (const [id, i] of this.hooked) if (!seen.has(id)) { i.removeEventListener('midimessage', this.onMessage); this.hooked.delete(id); }
    this.set({ devices, state: this.snap.settings.on ? 'on' : 'off', error: undefined });
    const now = new Set(devices.filter((d) => d.connected).map((d) => d.id));
    const fresh = this.primed ? devices.filter((d) => d.connected && !this.present.has(d.id)) : [];
    this.present = now; this.primed = true;
    for (const d of fresh) {
      if (!this.snap.settings.on || !inputChosen(this.snap.settings, d)) continue;
      for (const f of [...this.connects]) { try { f(d); } catch (err) { console.error('MIDI connect listener', err); } }
    }
  }

  /** Called once each time an input the setting hears is plugged in while MIDI is on (not for inputs already there when
   *  MIDI opened, nor for Push ports). gigig opens itself from this. Returns an unsubscribe. */
  onConnect(fn: (d: MidiDevice) => void): () => void { this.connects.add(fn); this.boot(); return () => { this.connects.delete(fn); }; }

  /** Activity per device for the settings list. */
  lastSeen(id: string): number { return this.last.get(id) ?? 0; }
}

/** Push ports are never hooked at all (their session owns them); every other input is, and the setting filters. */
const inputChosenAny = (name: string) => inputChosen({ on: true, inputs: 'all', channel: 'omni', transpose: 0, overrides: {} }, { id: '', name });

/** What the chip shows. */
export type ChipState = 'unsupported' | 'off' | 'asking' | 'denied' | 'none' | 'on';
export function chipState(s: MidiSnapshot): ChipState {
  if (s.state === 'unsupported' || s.state === 'asking' || s.state === 'denied') return s.state;
  if (!s.settings.on || s.state === 'off') return 'off';
  return heardInputs(s.settings, s.devices as SeenInput[]).length ? 'on' : 'none';
}

const G = globalThis as typeof globalThis & { __ozoMidiHub?: MidiHub };
/** The page's one hub. */
export function midiHub(): MidiHub {
  if (G.__ozoMidiHub) return G.__ozoMidiHub;
  const req = midiSupported() ? (o: { sysex: boolean }) => navigator.requestMIDIAccess(o) as unknown as Promise<AccessLike> : null;
  G.__ozoMidiHub = new MidiHub(req);
  return G.__ozoMidiHub;
}
