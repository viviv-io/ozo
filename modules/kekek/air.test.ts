// Jam on air: the wire check, snap/quantize/velocity maths, the stream page's receiver (timing, order, panic, voice
// cap, a dead cockpit), the cockpit's sender (one batch per frame, in order, panic at once), kekek's auto-open on a
// controller plug-in (a fake MIDIAccess), the keys overlay's fade and placement, and the kekek mixer strip.
import { describe, expect, test } from 'bun:test';
import { cleanJam, JAM_MAX_NOTES, type JamWire } from '../../station-virtual/core/jam';
import { quantizeAt, snapToKey, velocityCurve } from './jamMath';
import { IDLE_MS, JamRx, LOOKAHEAD_MS, MAX_VOICES } from './airRx';
import { JamSender, jamRelay, type TxDeps } from './airTx';
import { jamToSpeakers, localVoiceOn, readHear } from './jamMonitor';
import { jamLocalEnabled, jamSettings } from './jamSound';
import { startKekekAutoOpen } from './autoOpen';
import { kekekOpenSetting, connectClaimed } from './openSetting';
import { MidiHub } from '../keys/midiHub';
import { DEFAULT_MIDI } from '../keys/midiSettings';
import { defaultSound, ENGINES, engineGain, readSound } from '../broadcast/sound';
import { keysRange, placeSpot, SPOT_HOLD_MS, SPOT_OUT_MS, SpotFader } from '../../src/pages/broadcast/controlSpot';
import { speakerTapLevel } from '../../src/pages/broadcast/jam';

const A_MINOR = [9, 11, 0, 2, 4, 5, 7];
const wire = (p: Partial<JamWire> = {}): JamWire => ({ seq: 1, from: 'a', sent: 1000, armed: true, show: false, panic: false, opts: { snap: false, quantize: 0, curve: 'linear', sound: null, hear: 'local' }, notes: [], ...p });
const settle = () => new Promise((r) => setTimeout(r, 0));
const env = (now: number) => ({ now, keyPcs: A_MINOR, grid: null });

describe('the wire', () => {
  test('notes only, bad ones dropped, capped', () => {
    const w = cleanJam({ seq: 3, from: 'ab1', sent: 5, armed: true, opts: { quantize: 8, curve: 'soft', sound: 'Rubber Pluck', sysex: [240] }, notes: [{ t: 1, n: 60, v: 100 }, { t: 2, n: 200, v: 1 }, { t: 3, n: 61, v: -1 }, { t: 'x', n: 1, v: 1 }], name: 'My Keyboard' })!;
    expect(w.notes).toEqual([{ t: 1, n: 60, v: 100 }]);
    expect(w.opts).toEqual({ snap: true, quantize: 8, curve: 'soft', sound: 'Rubber Pluck', hear: 'local' });
    expect(JSON.stringify(w)).not.toContain('Keyboard');
    expect(JSON.stringify(w)).not.toContain('sysex');
    expect(cleanJam({ seq: 1, sent: 1, notes: Array.from({ length: 200 }, (_, i) => ({ t: i, n: 60, v: 1 })) })!.notes.length).toBe(JAM_MAX_NOTES);
    expect(cleanJam({ sent: 1 })).toBeNull();
    expect(cleanJam([1])).toBeNull();
    expect(cleanJam({ seq: 1, sent: 1, opts: { sound: '<script>' } })!.opts.sound).toBeNull();
    expect(cleanJam({ seq: 1, sent: 1, opts: { hear: 'stream' } })!.opts.hear).toBe('stream');
    expect(cleanJam({ seq: 1, sent: 1, opts: { hear: 'bus' } })!.opts.hear).toBe('bus');
    expect(cleanJam({ seq: 1, sent: 1, opts: { hear: 'nope' } })!.opts.hear).toBe('local');
    expect(cleanJam({ seq: 1, sent: 1, notes: [] })!.opts.hear).toBe('local');
  });
});

describe('jam monitor', () => {
  test('local voice follows Hear Here (hear=local) on or off air; speakers tap only for hear=stream; bus is neither', () => {
    expect(localVoiceOn(false, 'local')).toBe(true);
    expect(localVoiceOn(false, 'stream')).toBe(false);
    expect(localVoiceOn(false, 'bus')).toBe(false);
    expect(localVoiceOn(true, 'local')).toBe(true);
    expect(localVoiceOn(true, 'stream')).toBe(false);
    expect(jamToSpeakers('local')).toBe(false);
    expect(jamToSpeakers('stream')).toBe(true);
    expect(jamToSpeakers('bus')).toBe(false);
    expect(speakerTapLevel('local')).toBe(0);
    expect(speakerTapLevel('stream')).toBe(1);
    expect(speakerTapLevel('bus')).toBe(0);
    expect(readHear(undefined)).toBe('local');
    expect(readHear('stream')).toBe('stream');
    expect(readHear('bus')).toBe('bus');
  });
  test('sender syncs the local voice mute with hear (on or off air)', async () => {
    jamLocalEnabled(true);
    const r = (() => {
      let now = 0; const frames: (() => void)[] = [];
      const d: TxDeps = { post: async () => true, targets: () => ['a'], now: () => now, frame: (cb) => { frames.push(cb); } };
      return { s: new JamSender(d), frames, run: () => { const f = frames.splice(0); f.forEach((x) => x()); } };
    })();
    expect(jamSettings().localOn).toBe(true);
    r.s.arm(true); await Promise.resolve();
    expect(jamSettings().localOn).toBe(true); // default hear=local
    r.s.setOpts({ hear: 'stream' });
    expect(jamSettings().localOn).toBe(false);
    r.s.arm(false); await Promise.resolve();
    expect(jamSettings().localOn).toBe(false); // Hear Here still off while off air
    r.s.setOpts({ hear: 'local' });
    expect(jamSettings().localOn).toBe(true);
    jamLocalEnabled(true);
  });
});

describe('maths', () => {
  test('snap to key: in-key notes stay, others go to the nearest, ties down', () => {
    expect(snapToKey(60, A_MINOR)).toBe(60); // C
    expect(snapToKey(61, A_MINOR)).toBe(60); // C# between C and D: down
    expect(snapToKey(66, A_MINOR)).toBe(65); // F# → F
    expect(snapToKey(68, [9, 11, 0, 2, 4, 5, 8])).toBe(68); // harmonic minor's G#
    expect(snapToKey(70, A_MINOR)).toBe(69); // A# → A
    expect(snapToKey(61, [])).toBe(61);
  });
  test('quantize to the bar grid: nearest sixteenth or eighth, never into the past', () => {
    const grid = { t: 1000, n: 16, rowMs: 125 }; // row 16 (a bar line) at 1000 ms, 120 bpm sixteenths
    expect(quantizeAt(1040, grid, 16)).toBe(1000);
    expect(quantizeAt(1070, grid, 16)).toBe(1125);
    expect(quantizeAt(1130, grid, 8)).toBe(1250); // eighths count from the bar line: 1000, 1250
    expect(quantizeAt(1100, grid, 8)).toBe(1000);
    expect(quantizeAt(1040, grid, 16, 1010)).toBe(1125); // 1000 is gone: the next one
    expect(quantizeAt(1040, null, 16)).toBe(1040);
    expect(quantizeAt(1040, grid, 0, 1050)).toBe(1050);
  });
  test('velocity curves', () => {
    expect(velocityCurve(0.25, 'linear')).toBe(0.25);
    expect(velocityCurve(0.25, 'soft')).toBe(0.5);
    expect(velocityCurve(0.5, 'hard')).toBe(0.25);
    expect(velocityCurve(2, 'soft')).toBe(1);
  });
});

describe('the stream page receiver', () => {
  test('keeps the spacing as played, at a fixed lookahead past the quickest trip', () => {
    const rx = new JamRx();
    // batch 1 left at 1000 (sender clock) and arrived at 5010 (page clock): a 4010 ms clock difference
    const a = rx.receive(wire({ sent: 1000, notes: [{ t: 990, n: 60, v: 127 }, { t: 995, n: 64, v: 64 }] }), 5010, env(5010));
    expect(a.map((x) => x.kind === 'on' && [x.note, x.at])).toEqual([[60, 990 + 4010 + LOOKAHEAD_MS], [64, 995 + 4010 + LOOKAHEAD_MS]]);
    // batch 2 was slower on the way (4030): its notes still land on the first trip's mapping
    const b = rx.receive(wire({ seq: 2, sent: 1100, notes: [{ t: 1090, n: 60, v: 0 }] }), 5130, env(5130));
    expect(b).toEqual([{ kind: 'off', note: 60, at: 1090 + 4010 + LOOKAHEAD_MS }]);
  });
  test('order: an old or repeated batch is dropped; another sender has its own count', () => {
    const rx = new JamRx();
    expect(rx.receive(wire({ seq: 5, notes: [{ t: 1000, n: 60, v: 90 }] }), 1000, env(1000)).length).toBe(1);
    expect(rx.receive(wire({ seq: 5, notes: [{ t: 1000, n: 62, v: 90 }] }), 1001, env(1001))).toEqual([]);
    expect(rx.receive(wire({ seq: 4, notes: [{ t: 1000, n: 62, v: 90 }] }), 1001, env(1001))).toEqual([]);
    expect(rx.receive(wire({ seq: 1, from: 'b', notes: [{ t: 1000, n: 62, v: 90 }] }), 1002, env(1002)).length).toBe(1);
    // within a batch, notes go by their times
    const rx2 = new JamRx();
    const x = rx2.receive(wire({ notes: [{ t: 1003, n: 64, v: 90 }, { t: 1001, n: 60, v: 90 }] }), 1000, env(1000));
    expect(x.map((e) => (e as { note: number }).note)).toEqual([60, 64]);
  });
  test('a late note plays at once, never in the past', () => {
    const rx = new JamRx();
    rx.receive(wire({ sent: 1000 }), 1000, env(1000));
    const a = rx.receive(wire({ seq: 2, sent: 1000, notes: [{ t: 0, n: 60, v: 90 }] }), 1500, env(1500));
    expect((a[0] as { at: number }).at).toBe(1501);
  });
  test('snap to key, and a release follows the note it snapped to', () => {
    const rx = new JamRx();
    const on = rx.receive(wire({ opts: { snap: true, quantize: 0, curve: 'linear', sound: null, hear: 'local' }, notes: [{ t: 1000, n: 66, v: 127 }] }), 1000, env(1000));
    expect(on[0]).toMatchObject({ kind: 'on', note: 65, vel: 1 });
    expect(rx.held()).toEqual([65]);
    const off = rx.receive(wire({ seq: 2, opts: { snap: true, quantize: 0, curve: 'linear', sound: null, hear: 'local' }, notes: [{ t: 1100, n: 66, v: 0 }] }), 1100, env(1100));
    expect(off[0]).toMatchObject({ kind: 'off', note: 65 });
  });
  test('quantize moves a note and its release by the same amount', () => {
    const rx = new JamRx();
    const grid = { t: 0, n: 0, rowMs: 100 };
    const o = { snap: false, quantize: 16 as const, curve: 'linear' as const, sound: null, hear: 'local' as const };
    const on = rx.receive(wire({ sent: 1000, opts: o, notes: [{ t: 1000, n: 60, v: 90 }] }), 1000, { now: 1000, keyPcs: null, grid });
    expect((on[0] as { at: number }).at).toBe(1000 + LOOKAHEAD_MS + 60); // 1040 → 1100
    const off = rx.receive(wire({ seq: 2, sent: 1000, opts: o, notes: [{ t: 1200, n: 60, v: 0 }] }), 1001, { now: 1001, keyPcs: null, grid });
    expect((off[0] as { at: number }).at).toBe(1200 + LOOKAHEAD_MS + 60);
  });
  test('panic and disarm release everything at once', () => {
    const rx = new JamRx();
    rx.receive(wire({ notes: [{ t: 1000, n: 60, v: 90 }, { t: 1000, n: 64, v: 90 }] }), 1000, env(1000));
    expect(rx.held().length).toBe(2);
    expect(rx.receive(wire({ seq: 2, panic: true }), 1050, env(1050))).toEqual([{ kind: 'all-off', at: 1050 }]);
    expect(rx.held()).toEqual([]);
    rx.receive(wire({ seq: 3, notes: [{ t: 1100, n: 60, v: 90 }] }), 1100, env(1100));
    expect(rx.receive(wire({ seq: 4, armed: false, notes: [{ t: 1150, n: 62, v: 90 }] }), 1150, env(1150))).toEqual([{ kind: 'all-off', at: 1150 }]);
    expect(rx.held()).toEqual([]);
    // off air, notes are ignored
    expect(rx.receive(wire({ seq: 5, armed: false, notes: [{ t: 1200, n: 62, v: 90 }] }), 1200, env(1200))).toEqual([]);
  });
  test('a cockpit that goes quiet with notes held is released after IDLE_MS', () => {
    const rx = new JamRx();
    rx.receive(wire({ notes: [{ t: 1000, n: 60, v: 90 }] }), 1000, env(1000));
    expect(rx.tick(1000 + IDLE_MS - 1)).toEqual([]);
    expect(rx.tick(1000 + IDLE_MS + 1)).toEqual([{ kind: 'all-off', at: 1000 + IDLE_MS + 1 }]);
  });
  test('a hard cap on voices: the oldest gives way', () => {
    const rx = new JamRx();
    const notes = Array.from({ length: MAX_VOICES + 2 }, (_, i) => ({ t: 1000 + i, n: 48 + i, v: 90 }));
    const a = rx.receive(wire({ notes }), 1000, env(1000));
    expect(rx.held().length).toBe(MAX_VOICES);
    expect(a.filter((x) => x.kind === 'off').map((x) => (x as { note: number }).note)).toEqual([48, 49]);
    expect(rx.held()[0]).toBe(50);
  });
});

describe('the cockpit sender', () => {
  const rig = () => {
    let now = 0; const frames: (() => void)[] = []; const sent: { path: string; body: JamWire; keepalive?: boolean }[] = [];
    let hold: (() => void) | null = null; let holding = false;
    const d: TxDeps = {
      post: (path, body, keepalive) => { sent.push({ path, body: structuredClone(body), keepalive }); return holding ? new Promise((r) => { hold = () => r(true); }) : Promise.resolve(true); },
      targets: () => ['ozo-main'], now: () => now, frame: (cb) => { frames.push(cb); },
    };
    return { s: new JamSender(d), sent, frames, tick: (ms: number) => { now += ms; }, runFrame: () => { const f = frames.splice(0); f.forEach((x) => x()); }, setHold: (h: boolean) => { holding = h; }, release: () => hold?.() };
  };
  test('nothing goes out off air; on air, one batch per frame with each note timed', async () => {
    const r = rig();
    r.s.noteOn(60, 1); expect(r.frames.length).toBe(0);
    r.s.arm(true); await settle();
    expect(r.sent[0]!.body).toMatchObject({ armed: true, notes: [] });
    r.s.noteOn(60, 1); r.tick(5); r.s.noteOn(64, 0.5); r.tick(5); r.s.noteOff(60);
    expect(r.sent.length).toBe(1); // waits for the frame
    r.runFrame(); await settle();
    expect(r.sent.length).toBe(2);
    expect(r.sent[1]!.path).toBe('/api/streams/ozo-main/jam');
    expect(r.sent[1]!.body.notes).toEqual([{ t: 0, n: 60, v: 127 }, { t: 5, n: 64, v: 64 }, { t: 10, n: 60, v: 0 }]);
    expect(r.sent[1]!.body.seq).toBeGreaterThan(r.sent[0]!.body.seq);
  });
  test('one batch in flight: what comes meanwhile follows in order', async () => {
    const r = rig();
    r.s.arm(true); await settle();
    r.setHold(true);
    r.s.noteOn(60, 1); r.runFrame(); await settle();
    r.s.noteOn(62, 1); r.runFrame(); r.s.noteOn(64, 1); r.runFrame(); await settle();
    expect(r.sent.length).toBe(2);
    r.setHold(false); r.release(); await settle();
    expect(r.sent.length).toBe(3);
    expect(r.sent[2]!.body.notes.map((n) => n.n)).toEqual([62, 64]);
  });
  test('disarm and panic go out at once, no frame wait; a closing tab sends keepalive', async () => {
    const r = rig();
    r.s.arm(true); await settle();
    r.s.noteOn(60, 1); r.runFrame(); await settle();
    const n = r.sent.length;
    r.s.panic(); await settle();
    expect(r.sent[n]!.body.panic).toBe(true);
    r.s.arm(false); await settle();
    expect(r.sent.at(-1)!.body).toMatchObject({ armed: false, panic: true });
    r.s.arm(true); await settle();
    r.s.closing();
    expect(r.sent.at(-1)).toMatchObject({ keepalive: true, body: { armed: false, panic: true } });
  });
  test('a beat while notes are held, so the page can tell a dead cockpit', async () => {
    const r = rig();
    r.s.arm(true); await settle();
    r.s.noteOn(60, 1); r.runFrame(); await settle();
    const n = r.sent.length;
    r.tick(100); r.s.beat(); expect(r.frames.length).toBe(0);
    r.tick(400); r.s.beat(); r.runFrame(); await settle();
    expect(r.sent.length).toBe(n + 1);
  });
  test('the relay registry: attach, detach takes it off air', async () => {
    const r = rig();
    const off = jamRelay.attach(r.s);
    expect(jamRelay.get()).toBe(r.s);
    r.s.arm(true); off();
    expect(r.s.armed).toBe(false);
    expect(jamRelay.get()).toBeNull();
  });
});

describe('auto-open', () => {
  test('a controller plugged in opens kekek once per connection; never for what was there, never Push', async () => {
    type In = EventTarget & { id: string; name: string; manufacturer: string; state: string };
    const mk = (id: string, name: string): In => Object.assign(new EventTarget(), { id, name, manufacturer: '', state: 'connected' });
    const inputs = new Map<string, In>([['a', mk('a', 'Already here')]]);
    const access = { inputs, onstatechange: null as ((e: Event) => void) | null };
    const hub = new MidiHub(async () => access, { ...DEFAULT_MIDI, overrides: {} });
    const opened: string[] = [];
    const stop = startKekekAutoOpen((id) => opened.push(id), hub);
    expect(connectClaimed()).toBe(true);
    await hub.enable();
    expect(opened).toEqual([]);
    inputs.set('k', mk('k', 'KeyStep')); access.onstatechange!(new Event('statechange'));
    access.onstatechange!(new Event('statechange'));
    expect(opened).toEqual(['kekek']);
    inputs.set('p', mk('p', 'Ableton Push 2')); access.onstatechange!(new Event('statechange'));
    expect(opened).toEqual(['kekek']);
    kekekOpenSetting.set(false);
    inputs.get('k')!.state = 'disconnected'; access.onstatechange!(new Event('statechange'));
    inputs.get('k')!.state = 'connected'; access.onstatechange!(new Event('statechange'));
    expect(opened).toEqual(['kekek']); // the setting is off
    kekekOpenSetting.set(true);
    stop();
    expect(connectClaimed()).toBe(false);
    inputs.set('m', mk('m', 'MPK')); access.onstatechange!(new Event('statechange'));
    expect(opened).toEqual(['kekek']); // the cockpit closed: no more
  });
});

describe('the keys overlay', () => {
  test('appears on a note, stays while held, fades ~3 s after the last note, hides at once when disarmed', () => {
    const f = new SpotFader();
    expect(f.step(true, 0, -Infinity, 0)).toBe(0); // armed, nothing played: hidden
    expect(f.phase(true, 1, 100, 100)).toBe('in');
    f.step(true, 1, 100, 100); f.step(true, 1, 100, 200); f.step(true, 1, 100, 300);
    expect(f.alpha).toBe(1);
    expect(f.phase(true, 1, 100, 300)).toBe('shown');
    // released at 400: holds until 400 + SPOT_HOLD_MS
    for (let t = 400; t < 400 + SPOT_HOLD_MS; t += 200) f.step(true, 0, 400, t);
    expect(f.alpha).toBe(1);
    let t = 400 + SPOT_HOLD_MS;
    f.step(true, 0, 400, t);
    expect(f.phase(true, 0, 400, t)).toBe('out');
    for (; t < 400 + SPOT_HOLD_MS + SPOT_OUT_MS + 250; t += 100) f.step(true, 0, 400, t);
    expect(f.alpha).toBe(0);
    expect(f.phase(true, 0, 400, t)).toBe('hidden');
    // the cockpit's switch off (or disarm) while held: it fades out
    const g = new SpotFader();
    g.step(true, 1, 0, 0); g.step(true, 1, 0, 200);
    g.step(false, 1, 0, 400);
    expect(g.alpha).toBeLessThan(1);
  });
  test('the keys range moves only when a note falls outside it', () => {
    const r = keysRange([60, 64], null);
    expect(r).toEqual({ low: 48, high: 72 });
    expect(keysRange([50], r)).toBe(r);
    expect(keysRange([76], r)).toEqual({ low: 72, high: 96 });
    expect(keysRange([36, 70], null)).toEqual({ low: 36, high: 72 });
  });
  test('placed clear of every piece, or not at all', () => {
    const frame = { W: 1920, H: 1080, MX: 96, MY: 54, bottom: 1026 };
    expect(placeSpot(560, 196, [], frame)).toEqual({ x: 680, y: 54, w: 560, h: 196 });
    // an ident in the top left wide enough to reach the centre, a watermark top right: the right middle
    const ident = { x: 96, y: 54, w: 700, h: 60 }, dev = { x: 1500, y: 54, w: 324, h: 40 };
    expect(placeSpot(560, 196, [ident, { x: 600, y: 54, w: 800, h: 60 }, dev], frame)).toEqual({ x: 1264, y: 442, w: 560, h: 196 });
    const everywhere = [{ x: 0, y: 0, w: 1920, h: 1080 }];
    expect(placeSpot(560, 196, everywhere, frame)).toBeNull();
  });
});

describe('the kekek strip', () => {
  test('in the mixer, 0.7 by default, the fader rides it', () => {
    expect(ENGINES.some((e) => e.id === 'kekek' && e.what.length > 0)).toBe(true);
    expect(defaultSound().engines.kekek).toEqual({ on: true, level: 0.7 });
    expect(readSound({}).engines.kekek.level).toBe(0.7);
    expect(engineGain(readSound({ engines: { kekek: { level: 1.2 } } }), 'kekek')).toBe(1.2);
    expect(engineGain(readSound({ engines: { kekek: { on: false } } }), 'kekek')).toBe(0);
    expect(defaultSound().engines.pipip.level).toBe(1);
  });
});
