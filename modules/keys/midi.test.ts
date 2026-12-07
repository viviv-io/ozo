// The global MIDI setting and hub, with fakes (no browser, no device): saving, repair, migration from the old
// per-page memory, input/channel/override filters, Push 2 left alone, transpose with safe note-offs, and two synths
// both playing from one switch-on.
import { describe, expect, test } from 'bun:test';
import { MIDI_CHOICE_KEY } from '../instruments/midiChoice';
import { MidiHub, chipState } from './midiHub';
import {
  DEFAULT_MIDI, MIDI_SETTINGS_KEY, Transposer, accepts, channelFor, inputWords, isPushPort, loadMidiSettings, normalizeMidi, saveMidiSettings,
} from './midiSettings';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };
const KS = { id: 'a', name: 'Arturia KeyStep' };
const MPK = { id: 'b', name: 'MPK mini' };
const on = (ch = 1, note = 60, vel = 100) => new Uint8Array([0x90 | (ch - 1), note, vel]);
const off = (ch = 1, note = 60) => new Uint8Array([0x80 | (ch - 1), note, 0]);

describe('settings', () => {
  test('defaults, save and load', () => {
    const st = mem();
    expect(loadMidiSettings(st)).toEqual(DEFAULT_MIDI);
    saveMidiSettings({ ...DEFAULT_MIDI, on: true, channel: 3, transpose: -12 }, st);
    expect(loadMidiSettings(st)).toMatchObject({ on: true, channel: 3, transpose: -12, inputs: 'all' });
  });
  test('repairs bad values', () => {
    expect(normalizeMidi({ on: 'yes', channel: 22, transpose: 99, inputs: [{ id: 1 }], overrides: { x: { channel: 0 } } }))
      .toEqual({ on: false, channel: 'omni', transpose: 48, inputs: 'all', overrides: { x: { channel: 'omni' } } });
    const st = mem(); st.setItem(MIDI_SETTINGS_KEY, '{broken'); expect(loadMidiSettings(st).on).toBe(false);
  });
  test('migrates the old per-page memory once, keeping the old key', () => {
    const st = mem(); st.setItem(MIDI_CHOICE_KEY, JSON.stringify({ listen: true, device: KS }));
    expect(loadMidiSettings(st)).toMatchObject({ on: true, inputs: [KS], channel: 'omni' });
    expect(st.m.has(MIDI_SETTINGS_KEY)).toBe(true);
    expect(st.m.has(MIDI_CHOICE_KEY)).toBe(true);
    // The new setting wins from then on.
    saveMidiSettings({ ...DEFAULT_MIDI, on: false }, st);
    expect(loadMidiSettings(st).on).toBe(false);
  });
});

describe('filters', () => {
  const s = { ...DEFAULT_MIDI, on: true };
  test('off hears nothing; system messages are not for synths', () => {
    expect(accepts({ ...s, on: false }, KS, on())).toBe(false);
    expect(accepts(s, KS, on())).toBe(true);
    expect(accepts(s, KS, [0xf8])).toBe(false);
  });
  test('chosen inputs by id, or by name under a new id', () => {
    const c = { ...s, inputs: [KS] };
    expect(accepts(c, KS, on())).toBe(true);
    expect(accepts(c, { id: 'new', name: KS.name }, on())).toBe(true);
    expect(accepts(c, MPK, on())).toBe(false);
  });
  test('channel, and a per-synth override', () => {
    const c = { ...s, channel: 2 as const, overrides: { pipip: { channel: 'omni' as const } } };
    expect(accepts(c, KS, on(1))).toBe(false);
    expect(accepts(c, KS, on(2))).toBe(true);
    expect(accepts(c, KS, on(5), 'pipip')).toBe(true);
    expect(channelFor(c, 'kekek')).toBe(2);
  });
  test('Push 2 ports are never heard (senes owns them)', () => {
    expect(isPushPort('Ableton Push 2 Live Port')).toBe(true);
    expect(isPushPort('Ableton Push 2 User Port')).toBe(true);
    expect(accepts(s, { id: 'p', name: 'Ableton Push 2 Live Port' }, on())).toBe(false);
  });
  test('input words', () => {
    const devs = [{ ...KS, connected: true }, { ...MPK, connected: true }, { id: 'p', name: 'Ableton Push 2 User Port', connected: true }];
    expect(inputWords(s, devs)).toBe('All inputs (2)');
    expect(inputWords(s, devs.slice(0, 1))).toBe('Arturia KeyStep');
    expect(inputWords({ ...s, inputs: [MPK] }, devs)).toBe('MPK mini');
  });
});

describe('Transposer', () => {
  test('moves notes, and a held note lets go where it started even after transpose changes', () => {
    const t = new Transposer();
    expect(t.apply(on(1, 60), 12)![1]).toBe(72);
    expect(t.apply(off(1, 60), 0)![1]).toBe(72);
    expect(t.apply(new Uint8Array([0xb0, 64, 127]), 12)![1]).toBe(64);
  });
  test('notes pushed out of range are dropped, both halves', () => {
    const t = new Transposer();
    expect(t.apply(on(1, 120), 12)).toBeNull();
    expect(t.apply(off(1, 120), 12)).toBeNull();
  });
});

// A fake Web MIDI: inputs are EventTargets that can be sent messages.
function fakeMidi(names: { id: string; name: string }[]) {
  const inputs = new Map<string, EventTarget & { id: string; name: string; manufacturer: string; state: string }>();
  for (const n of names) inputs.set(n.id, Object.assign(new EventTarget(), { ...n, manufacturer: '', state: 'connected' }));
  const access = { inputs, onstatechange: null as ((e: Event) => void) | null };
  let asked = 0;
  const send = (id: string, data: Uint8Array) => { const e = new Event('midimessage') as Event & { data: Uint8Array }; e.data = data; inputs.get(id)!.dispatchEvent(e); };
  return { request: async () => { asked++; return access; }, send, asked: () => asked };
}

describe('MidiHub', () => {
  test('one switch-on: two synths both play, no per-synth enabling', async () => {
    const f = fakeMidi([KS, { id: 'p', name: 'Ableton Push 2 Live Port' }]);
    const hub = new MidiHub(f.request, { ...DEFAULT_MIDI, overrides: {} });
    const a: number[] = [], b: number[] = [];
    hub.listen((d) => a.push(d[1]!), 'instruments:wawaw');
    hub.listen((d) => b.push(d[1]!), 'pipip');
    expect(chipState(hub.get())).toBe('off');
    await hub.enable();
    expect(f.asked()).toBe(1);
    expect(chipState(hub.get())).toBe('on');
    f.send('a', on(1, 60));
    f.send('p', on(1, 36)); // Push 2: left to senes
    expect(a).toEqual([60]); expect(b).toEqual([60]);
    expect(hub.get().lastNote).toBeGreaterThan(0);
    // A synth that mounts later plays straight away.
    const c: number[] = [];
    hub.listen((d) => c.push(d[1]!), 'kekek');
    hub.update({ transpose: 12 });
    f.send('a', on(1, 62));
    expect(c).toEqual([74]);
    // Override: pipip only on channel 2.
    hub.setOverride('pipip', 2);
    f.send('a', on(1, 64));
    expect(b).toEqual([60, 74]);
    f.send('a', on(2, 64));
    expect(b).toEqual([60, 74, 76]);
    hub.disable();
    f.send('a', on(1, 65));
    expect(a.length).toBe(4);
    expect(chipState(hub.get())).toBe('off');
  });
  test('none when on with no keyboard; unsupported without Web MIDI', async () => {
    const hub = new MidiHub(fakeMidi([]).request, { ...DEFAULT_MIDI, overrides: {} });
    await hub.enable();
    expect(chipState(hub.get())).toBe('none');
    expect(chipState(new MidiHub(null, { ...DEFAULT_MIDI, overrides: {} }).get())).toBe('unsupported');
  });
  test('refused access shows denied', async () => {
    const hub = new MidiHub(async () => { throw new Error('no'); }, { ...DEFAULT_MIDI, overrides: {} });
    await hub.enable();
    expect(chipState(hub.get())).toBe('denied');
  });
  test('onConnect: once per plug-in while on, never for what was there at start, Push or unchosen inputs', async () => {
    type In = EventTarget & { id: string; name: string; manufacturer: string; state: string };
    const mk = (n: { id: string; name: string }): In => Object.assign(new EventTarget(), { ...n, manufacturer: '', state: 'connected' });
    const inputs = new Map<string, In>([[KS.id, mk(KS)]]);
    const access = { inputs, onstatechange: null as ((e: Event) => void) | null };
    const hub = new MidiHub(async () => access, { ...DEFAULT_MIDI, overrides: {} });
    const seen: string[] = [];
    hub.onConnect((d) => seen.push(d.name));
    await hub.enable();
    expect(seen).toEqual([]); // the KeyStep was already there
    inputs.set(MPK.id, mk(MPK)); access.onstatechange!(new Event('statechange'));
    access.onstatechange!(new Event('statechange')); // a second event for the same port (Chrome sends open too)
    expect(seen).toEqual(['MPK mini']);
    inputs.set('p', mk({ id: 'p', name: 'Ableton Push 2 Live Port' })); access.onstatechange!(new Event('statechange'));
    expect(seen).toEqual(['MPK mini']);
    inputs.get(MPK.id)!.state = 'disconnected'; access.onstatechange!(new Event('statechange'));
    inputs.get(MPK.id)!.state = 'connected'; access.onstatechange!(new Event('statechange'));
    expect(seen).toEqual(['MPK mini', 'MPK mini']); // unplugged and plugged back: a new connect
    hub.update({ inputs: [KS] });
    inputs.set('c', mk({ id: 'c', name: 'Other keys' })); access.onstatechange!(new Event('statechange'));
    expect(seen.length).toBe(2); // not an input the setting hears
  });
});
