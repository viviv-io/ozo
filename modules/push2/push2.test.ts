// Push 2 in senes, with fakes: no device, no browser. The pad map and banking, the scale layout, LED colour choice,
// encoder decoding into senes's levels and parameters, the palette SysEx, the Live-running check, and a whole session
// over fake Web MIDI ports (Live running, Live mode, User mode).
import { describe, expect, test } from 'bun:test';
import {
  ControlMapper, PUSH2_BUTTONS, PUSH2_SCENE_CCS, Push2LedFrame, decodeMidiMessage, isSafePush2Sysex, push2ManualMap,
  push2ModeSysex, push2PadNote, type MidiAccessLike, type MidiInputLike, type MidiOutputLike,
} from '@quasar/push-mapper';
import { FIXED, PalettePlan, fixedIndex, ledRgb, parseCssColor, type Rgb } from './colors';
import { Push2Controller, clipLed, type SenesEngine, type SenesExtras, type SenesModel } from './controller';
import { cellToPad, moveBank, padIsRoot, padToCell, padToNote, padsForNote } from './layout';
import { writeLeds } from './render';
import { liveRunning, processNames } from './routes';
import { Push2Session } from './session';

/* ---- fakes ---- */

function fakeModel(tracks = 4, scenes = 6) {
  const calls: string[] = [];
  const slots = Array.from({ length: tracks }, (_, t) => Array.from({ length: scenes }, (_, s) => ((t + s) % 3 === 2 ? null : `c${t}${s}`)));
  const clips = Object.fromEntries(slots.flat().filter(Boolean).map((id) => [id!, { name: id!, length: 8 }]));
  let view = { pos: 0, tracks: Array.from({ length: tracks }, () => ({ playing: null as { scene: number; progress: number } | null, next: null as { scene: number } | 'stop' | 'arr' | null })) };
  const m = {
    song: { name: 'Test', bpm: 140, tracks: Array.from({ length: tracks }, (_, t) => ({ name: `T${t}`, color: 'var(--x)', instrument: 'x', preset: 'p' })), scenes: Array.from({ length: scenes }, (_, s) => ({ name: `S${s}` })), slots, clips },
    running: false as boolean, recording: false as boolean,
    muted: Array(tracks).fill(false) as boolean[], soloed: Array(tracks).fill(false) as boolean[], volume: Array(tracks).fill(0.8) as number[],
    selection: { cell: null as { t: number; s: number } | null },
    view: () => view,
    setTempo(b: number) { calls.push(`tempo ${b}`); m.song.bpm = b; },
    setRecording(on: boolean) { calls.push(`rec ${on}`); m.recording = on; },
    launch(t: number, s: number) { calls.push(`launch ${t} ${s}`); },
    launchScene(s: number) { calls.push(`scene ${s}`); },
    stopTrack(t: number) { calls.push(`stop ${t}`); },
    stopAll() { calls.push('stopAll'); },
    setMute(t: number, on: boolean) { calls.push(`mute ${t} ${on}`); m.muted[t] = on; },
    setSolo(t: number, on: boolean) { calls.push(`solo ${t} ${on}`); m.soloed[t] = on; },
    setVolume(t: number, v: number) { m.volume[t] = v; },
    setSelection(p: { cell?: { t: number; s: number } | null }) { if (p.cell !== undefined) m.selection.cell = p.cell; },
  } satisfies SenesModel & Record<string, unknown>;
  return { m, calls, setView: (v: typeof view) => { view = v; } };
}

function fakeEngine(): SenesEngine & { notes: string[]; values: Record<string, number> } {
  const values: Record<string, number> = { cutoff: 1000, wave: 0 };
  const notes: string[] = [];
  return {
    notes, values,
    params: [
      { id: 'cutoff', label: 'Cutoff', group: 'Filter', min: 20, max: 20000, step: 1, default: 1000, unit: 'Hz', curve: 'log' },
      { id: 'wave', label: 'Wave', group: 'Osc', min: 0, max: 2, step: 1, default: 0, options: ['Saw', 'Square', 'Sine'] },
      ...Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, label: `P${i}`, group: 'X', min: 0, max: 1, step: 0.01, default: 0 })),
    ],
    getParam: (id) => values[id] ?? 0,
    setParam: (id, v) => { values[id] = v; },
    noteOn: (n) => notes.push(`on ${n}`),
    noteOff: (n) => notes.push(`off ${n}`),
  };
}

const COLORS: Rgb[] = [[255, 0, 0], [0, 200, 255], [255, 200, 0], [120, 0, 255]];
function setup(tracks = 4, scenes = 6) {
  const f = fakeModel(tracks, scenes);
  const engine = fakeEngine();
  let toggles = 0;
  const extras: SenesExtras = { toggle: () => { toggles++; }, ready: async () => {}, engine: () => engine, trackRgb: (t) => COLORS[t % 4]! };
  let clock = 0;
  const c = new Push2Controller(f.m, extras, () => clock);
  const mapper = new ControlMapper(push2ManualMap());
  const send = (bytes: number[]) => { for (const e of mapper.map(decodeMidiMessage(bytes)!)) c.handle(e); };
  const press = (cc: number) => send([0xb0, cc, 127]);
  const release = (cc: number) => send([0xb0, cc, 0]);
  return { ...f, c, engine, send, press, release, toggles: () => toggles, tick: (ms: number) => { clock += ms; } };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

/* ---- the pad map ---- */

describe('pads and the Session grid', () => {
  test('pad note to cell and back, banked', () => {
    const bank = { track: 0, scene: 0 };
    expect(padToCell(92, bank)).toEqual({ t: 0, s: 0 }); // top left: track 1, scene 1
    expect(padToCell(99, bank)).toEqual({ t: 7, s: 0 });
    expect(padToCell(36, bank)).toEqual({ t: 0, s: 7 }); // bottom left: scene 8
    expect(padToCell(30, bank)).toBeNull();
    const b2 = { track: 3, scene: 5 };
    for (let note = 36; note <= 99; note++) {
      const c = padToCell(note, b2)!;
      expect(cellToPad(c.t, c.s, b2)).toBe(note);
    }
    expect(cellToPad(2, 5, b2)).toBeNull();
    expect(cellToPad(11, 5, b2)).toBeNull();
  });

  test('arrows bank one step, Shift eight, and stay on the song', () => {
    expect(moveBank({ track: 0, scene: 0 }, 'down', false, 4, 20)).toEqual({ track: 0, scene: 1 });
    expect(moveBank({ track: 0, scene: 0 }, 'down', true, 4, 20)).toEqual({ track: 0, scene: 8 });
    expect(moveBank({ track: 0, scene: 0 }, 'up', false, 4, 20)).toEqual({ track: 0, scene: 0 });
    expect(moveBank({ track: 0, scene: 0 }, 'right', true, 4, 20)).toEqual({ track: 3, scene: 0 });
  });

  test('a pad launches its clip; an empty slot stops the track; Session held fires the row', async () => {
    const s = setup();
    s.send([0x90, push2PadNote(1, 0), 100]); // track 0 scene 1
    await flush();
    expect(s.calls).toContain('launch 0 1');
    expect(s.m.selection.cell).toEqual({ t: 0, s: 1 });
    s.send([0x90, push2PadNote(2, 0), 100]); // (0+2)%3==2: empty
    expect(s.calls).toContain('stop 0');
    s.press(PUSH2_BUTTONS.session);
    s.send([0x90, push2PadNote(4, 2), 100]);
    await flush();
    expect(s.calls).toContain('scene 4');
    s.release(PUSH2_BUTTONS.session);
    // outside the song does nothing
    const n = s.calls.length;
    s.send([0x90, push2PadNote(0, 6), 100]);
    await flush();
    expect(s.calls.length).toBe(n);
  });

  test('scene buttons, Stop Clip, Shift + Stop Clip, Record, Play, mute and solo', async () => {
    const s = setup();
    s.press(PUSH2_SCENE_CCS[2]); await flush();
    expect(s.calls).toContain('scene 2');
    s.press(PUSH2_BUTTONS.stopClip);
    s.send([0xb0, 22, 127]); // lower 3
    expect(s.calls).toContain('stop 2');
    s.release(PUSH2_BUTTONS.stopClip);
    s.press(PUSH2_BUTTONS.shift); s.press(PUSH2_BUTTONS.stopClip);
    expect(s.calls).toContain('stopAll');
    s.release(PUSH2_BUTTONS.stopClip); s.release(PUSH2_BUTTONS.shift);
    s.press(PUSH2_BUTTONS.record);
    expect(s.m.recording).toBe(true);
    s.press(PUSH2_BUTTONS.play);
    expect(s.toggles()).toBe(1);
    s.send([0xb0, 103, 127]); // upper 2: mute track 1
    expect(s.m.muted[1]).toBe(true);
  });
});

/* ---- encoders ---- */

describe('encoders', () => {
  test('relative ticks move track levels (Mix), fine with Shift, clamped', () => {
    const s = setup();
    s.send([0xb0, 71, 20]); // +20 ticks
    expect(s.m.volume[0]).toBeCloseTo(0.9, 5);
    s.send([0xb0, 72, 128 - 40]); // -40 ticks on track 2
    expect(s.m.volume[1]).toBeCloseTo(0.6, 5);
    s.press(PUSH2_BUTTONS.shift);
    s.send([0xb0, 71, 10]);
    expect(s.m.volume[0]).toBeCloseTo(0.91, 5);
    s.release(PUSH2_BUTTONS.shift);
    s.send([0xb0, 71, 63]); s.send([0xb0, 71, 63]);
    expect(s.m.volume[0]).toBe(1);
    s.send([0xb0, 78, 5]); // track 8 doesn't exist
    expect(s.m.volume.length).toBe(4);
  });

  test('Device puts the selected track\'s parameters on the encoders, paged by 8', () => {
    const s = setup();
    s.press(PUSH2_BUTTONS.device);
    const before = s.engine.values.cutoff!;
    s.send([0xb0, 71, 20]);
    expect(s.engine.values.cutoff!).toBeGreaterThan(before);
    expect(s.c.encoderLabels()[0]!.label).toBe('Cutoff');
    s.send([0xb0, 72, 7]); // a choice moves one option per six ticks
    expect(s.engine.values.wave).toBe(1);
    s.press(PUSH2_BUTTONS.pageRight);
    expect(s.c.devicePage).toBe(1);
    expect(s.c.encoderLabels()[0]!.label).toBe('P6');
    s.press(PUSH2_BUTTONS.mix);
    expect(s.c.encoderLabels()[0]!.label).toBe('Level');
  });

  test('tempo encoder and tap tempo', () => {
    const s = setup();
    s.send([0xb0, 14, 2]);
    expect(s.m.song.bpm).toBe(142);
    s.press(PUSH2_BUTTONS.tapTempo); s.release(PUSH2_BUTTONS.tapTempo);
    s.tick(500);
    s.press(PUSH2_BUTTONS.tapTempo); s.release(PUSH2_BUTTONS.tapTempo);
    expect(s.m.song.bpm).toBe(120);
  });
});

/* ---- note mode ---- */

describe('note mode', () => {
  const l = { root: 9, scale: 'minor' as const, octave: 3 };
  test('in-key fourths layout: root bottom left, a degree to the right, a fourth up', () => {
    expect(padToNote(36, l)).toBe(45); // A2
    expect(padToNote(37, l)).toBe(47); // B
    expect(padToNote(38, l)).toBe(48); // C
    expect(padToNote(44, l)).toBe(50); // a row up: D, a fourth above A
    expect(padIsRoot(36, l)).toBe(true);
    expect(padIsRoot(43, l)).toBe(true); // 7 degrees right is the octave
    expect(padsForNote(50, l)).toEqual([39, 44]);
    // every pad is in key
    const pcs = new Set([9, 11, 0, 2, 4, 5, 7]);
    for (let p = 36; p <= 99; p++) expect(pcs.has(padToNote(p, l)! % 12)).toBe(true);
  });

  test('pads play the selected track\'s sound and release what they started', () => {
    const s = setup();
    s.press(PUSH2_BUTTONS.note);
    s.send([0x90, 36, 100]);
    s.send([0x80, 36, 0]);
    expect(s.engine.notes).toEqual(['on 45', 'off 45']);
    s.press(PUSH2_BUTTONS.octaveUp);
    s.send([0x90, 36, 100]);
    s.press(PUSH2_BUTTONS.session); // leaving note mode lets go of held notes
    expect(s.engine.notes.slice(-2)).toEqual(['on 57', 'off 57']);
  });
});

/* ---- LEDs ---- */

describe('LED colour choice', () => {
  test('clip pads: dark empty, dim stopped, pulse queued, bright playing, red recording; Reduce Motion is steady', () => {
    const s = setup();
    const v = { pos: 0, tracks: [{ playing: { scene: 0, progress: 0 }, next: { scene: 1 } }, { playing: null, next: null }, { playing: null, next: null }, { playing: null, next: null }] };
    expect(clipLed(s.m, { trackRgb: (t) => COLORS[t]! }, v, 0, 0, false)).toEqual({ rgb: COLORS[0]!, level: 'bright' });
    expect(clipLed(s.m, { trackRgb: (t) => COLORS[t]! }, v, 0, 1, false)).toMatchObject({ anim: 'pulse', level: 'bright', from: { level: 'dim' } });
    expect(clipLed(s.m, { trackRgb: (t) => COLORS[t]! }, v, 0, 1, true)).toEqual({ rgb: [255, 255, 255], level: 'bright' });
    expect(clipLed(s.m, { trackRgb: (t) => COLORS[t]! }, v, 1, 0, false)).toEqual({ rgb: COLORS[1]!, level: 'dim' });
    expect(clipLed(s.m, { trackRgb: (t) => COLORS[t]! }, v, 0, 2, false)).toBeNull(); // empty slot
    s.m.recording = true;
    expect(clipLed(s.m, { trackRgb: (t) => COLORS[t]! }, v, 0, 0, false)!.rgb).toEqual([255, 30, 20]);
  });

  test('palette: one programmed entry per colour and level, SysEx first and only documented commands', () => {
    const plan = new PalettePlan(true);
    const a = plan.index([255, 0, 0], 'bright');
    expect(plan.index([255, 0, 0], 'bright')).toBe(a);
    const b = plan.index([255, 0, 0], 'dim');
    expect(b).not.toBe(a);
    const sysex = plan.take();
    expect(sysex).toHaveLength(3); // two entries + reapply
    for (const x of sysex) expect(isSafePush2Sysex(x)).toBe(true);
    expect(plan.take()).toEqual([]);
    for (const fixed of Object.values(FIXED)) expect([a, b]).not.toContain(fixed);
    // no SysEx: the manual's fixed entries
    const off = new PalettePlan(false);
    expect(off.index([255, 0, 0], 'bright')).toBe(FIXED.red);
    expect(off.index([10, 255, 10], 'bright')).toBe(FIXED.green);
    expect(fixedIndex([200, 200, 200], 'bright')).toBe(FIXED.white);
    expect(off.index([10, 255, 10], 'dim')).toBe(FIXED.darkGrey);
  });

  test('colours: CSS parsing and LED levels', () => {
    expect(parseCssColor('rgb(10, 20, 30)')).toEqual([10, 20, 30]);
    expect(parseCssColor('#0f8')).toEqual([0, 255, 136]);
    expect(parseCssColor('var(--x)')).toBeNull();
    expect(ledRgb([100, 40, 0], 'bright')).toEqual([255, 102, 0]);
    expect(Math.max(...ledRgb([100, 50, 0], 'dim'))).toBeLessThan(60);
  });

  test('writeLeds: a queued clip pulses at most 3 Hz from its dim colour, and steady under Reduce Motion', () => {
    const s = setup();
    s.setView({ pos: 0, tracks: [{ playing: null, next: { scene: 0 } }, { playing: null, next: null }, { playing: null, next: null }, { playing: null, next: null }] });
    const out: number[][] = [];
    const plan = new PalettePlan(true);
    const frame = new Push2LedFrame((b) => out.push(Array.from(b)));
    writeLeds(s.c.leds(false), plan, frame, (b) => out.push(Array.from(b)), false);
    const pad = push2PadNote(0, 0);
    const msgs = out.filter((m) => m[1] === pad && (m[0]! & 0xf0) === 0x90);
    expect(msgs.map((m) => m[0]! & 0x0f)).toEqual([0, 9]); // base colour static, then pulse (quarter = 2 Hz at 120)
    expect(out.findIndex((m) => m[0] === 0xf0)).toBeLessThan(out.findIndex((m) => m[1] === pad));
    out.length = 0;
    const plain = new Push2LedFrame((b) => out.push(Array.from(b)));
    writeLeds(s.c.leds(true), new PalettePlan(true), plain, () => {}, true);
    expect(out.filter((m) => (m[0]! & 0x0f) !== 0)).toEqual([]); // nothing animated
  });
});

/* ---- conflicts ---- */

describe('Ableton Live detection', () => {
  test('process names', () => {
    const run = (out: string) => () => ({ exitCode: 0, stdout: out });
    expect(liveRunning(processNames(run('COMM\nFinder\nLive\nSafari\n')))).toBe(true);
    expect(liveRunning(processNames(run('COMM\nFinder\nLiveLink\n')))).toBe(false);
    expect(liveRunning(processNames(() => ({ exitCode: 1, stdout: '' })))).toBeNull();
  });
});

function fakeMidi() {
  const sent: number[][] = [];
  const port = (id: string, name: string, type: 'input' | 'output') => ({
    id, name, manufacturer: 'Ableton', state: 'connected' as const, connection: 'closed' as 'open' | 'closed' | 'pending', type,
    onmidimessage: null as ((e: { data: Uint8Array; timeStamp: number }) => void) | null,
    async open() { this.connection = 'open'; return this; }, async close() { this.connection = 'closed'; return this; },
    send(d: number[] | Uint8Array) { sent.push(Array.from(d)); },
  });
  const userIn = port('ui', 'Ableton Push 2 User Port', 'input'), liveIn = port('li', 'Ableton Push 2 Live Port', 'input');
  const userOut = port('uo', 'Ableton Push 2 User Port', 'output'), liveOut = port('lo', 'Ableton Push 2 Live Port', 'output');
  const access = {
    inputs: new Map([[userIn.id, userIn], [liveIn.id, liveIn]]) as unknown as MidiAccessLike['inputs'],
    outputs: new Map([[userOut.id, userOut], [liveOut.id, liveOut]]) as unknown as MidiAccessLike['outputs'],
    onstatechange: null,
  } as MidiAccessLike;
  const emit = (p: typeof userIn, b: number[]) => p.onmidimessage?.({ data: Uint8Array.from(b), timeStamp: 0 });
  return { access, sent, userIn: userIn as unknown as MidiInputLike & typeof userIn, liveIn, userOut: userOut as unknown as MidiOutputLike, emit };
}

describe('Push2Session with fake ports', () => {
  test('Live running: stays out of the way, sends nothing, explains', async () => {
    const f = fakeMidi();
    const s = new Push2Session({ requestMIDIAccess: async () => f.access, fetchLive: async () => true });
    await s.connect();
    const st = setup();
    s.attach(st.m, { toggle() {}, ready: async () => {}, engine: () => null, trackRgb: () => [255, 0, 0] }, { reduceMotion: () => false, level: () => 0 });
    expect(s.status.verdict?.state).toBe('live-owns');
    expect(s.status.message).toContain('Quit Live');
    f.emit(f.liveIn, [0x90, 40, 100]); // someone playing Push in Live
    f.emit(f.liveIn, [0xb0, 59, 127]); // User pressed: Live answers it, not us
    await new Promise((r) => setTimeout(r, 60));
    expect(f.sent).toEqual([]);
    expect(s.setUserMode(true)).toBe(false);
    await s.disconnect();
  });

  test('nobody else: connect switches to User mode, LEDs follow senes, pads drive it, disconnect restores Live mode', async () => {
    const f = fakeMidi();
    const s = new Push2Session({ requestMIDIAccess: async () => f.access, fetchLive: async () => false });
    await s.connect();
    expect(f.sent[0]).toEqual(Array.from(push2ModeSysex(true)));
    f.emit(f.userIn, Array.from(push2ModeSysex(true))); // the device's reply
    expect(s.status.verdict?.state).toBe('ready');
    const st = setup();
    s.attach(st.m, { toggle() {}, ready: async () => {}, engine: () => null, trackRgb: (t) => COLORS[t]! }, { reduceMotion: () => false, level: () => 0 });
    await new Promise((r) => setTimeout(r, 80));
    expect(f.sent.some((m) => m[0] === 0xf0 && m[6] === 0x03)).toBe(true); // palette programmed
    expect(f.sent.some((m) => m[0] === 0x90 && m[1] === push2PadNote(0, 0))).toBe(true); // clip pad lit
    expect(f.sent.filter((m) => m[0] === 0xf0).every((m) => isSafePush2Sysex(m))).toBe(true);
    f.emit(f.userIn, [0x90, push2PadNote(0, 1), 100]);
    await flush();
    expect(st.calls).toContain('launch 1 0');
    // the same pad on the Live port is not ours
    f.emit(f.liveIn, [0x90, push2PadNote(0, 0), 100]);
    await flush();
    expect(st.calls).not.toContain('launch 0 0');
    f.sent.length = 0;
    await s.disconnect();
    expect(f.sent.at(-1)).toEqual(Array.from(push2ModeSysex(false)));
  });

  test('no Web MIDI or no Push: plain messages', async () => {
    const none = new Push2Session({ requestMIDIAccess: null });
    expect((await none.connect()).midi).toBe('unsupported');
    expect(none.status.message).toContain('Web MIDI');
    const empty = new Push2Session({ requestMIDIAccess: async () => ({ inputs: new Map(), outputs: new Map(), onstatechange: null }) as unknown as MidiAccessLike, fetchLive: async () => false });
    expect((await empty.connect()).midi).toBe('absent');
    expect(new Push2Session({ usb: null }).status.display.state).toBe('unsupported');
  });
});
