// senes across windows: the host/guest link (sync.ts) on two channels in one test, senes's mirror and commands
// (link.ts), the handover when the playing window closes, and the split layout state (layout.ts).
import { describe, expect, test } from 'bun:test';
import { manualTimer, type NoteTarget } from '../sequencer';
import { DEFAULT_LAYOUT, layoutReducer, panesOf, parseLayout } from './layout';
import { createDawLink, runCommand, stateOf } from './link';
import { lowTideSong } from './song';
import { memoryHub, openLink } from './sync';
import { DawTransport } from './transport';

/** Timers the test fires by hand. */
function timers() {
  const q: (() => void)[] = [];
  return { setTimeout: (fn: () => void) => { q.push(fn); }, fire: () => { while (q.length) q.shift()!(); } };
}

describe('sync: two windows on one channel', () => {
  test('the first becomes host, the second a guest that gets the state and sends commands', () => {
    const hub = memoryHub(), tm = timers();
    let hostState = { n: 1 };
    let guestSeen = null as { n: number } | null;
    const a = openLink<{ n: number }, { add: number }>({ name: 'x', id: 'a', port: hub.port, setTimeout: tm.setTimeout, snapshot: () => hostState, apply: () => {}, run: (c) => { hostState = { n: hostState.n + c.add }; } });
    hub.flush(); tm.fire();
    expect(a.role).toBe('host');
    const b = openLink<{ n: number }, { add: number }>({ name: 'x', id: 'b', port: hub.port, setTimeout: tm.setTimeout, snapshot: () => ({ n: -1 }), apply: (s) => { guestSeen = s; }, run: () => { throw new Error('guest ran a command'); } });
    hub.flush(); tm.fire();
    expect(b.role).toBe('guest');
    expect(guestSeen).toEqual({ n: 1 });
    b.command({ add: 4 });
    hub.flush();
    expect(hostState.n).toBe(5);
    expect(guestSeen).toEqual({ n: 5 });
    expect(a.peers).toEqual(['b']);
  });

  test('closing the host hands its last state to the guest, which becomes host; closing a guest changes nothing', () => {
    const hub = memoryHub(), tm = timers();
    let promoted: unknown = 'never';
    const a = openLink<string, never>({ name: 'x', id: 'a', port: hub.port, setTimeout: tm.setTimeout, snapshot: () => 'song A', apply: () => {}, run: () => {} });
    hub.flush(); tm.fire();
    const b = openLink<string, never>({ name: 'x', id: 'b', port: hub.port, setTimeout: tm.setTimeout, snapshot: () => 'song B', apply: () => {}, run: () => {}, promoted: (s) => { promoted = s; } });
    const c = openLink<string, never>({ name: 'x', id: 'c', port: hub.port, setTimeout: tm.setTimeout, snapshot: () => 'song C', apply: () => {}, run: () => {} });
    hub.flush(); tm.fire();
    c.close(); hub.flush();
    expect(a.role).toBe('host');
    expect(a.peers).toEqual(['b']);
    a.close(); hub.flush();
    expect(b.role).toBe('host');
    expect(promoted).toBe('song A');
  });

  test('two hosts at once settle on the lower id', () => {
    const hub = memoryHub(), tm = timers();
    const mk = (id: string) => openLink<string, never>({ name: 'x', id, port: hub.port, setTimeout: tm.setTimeout, snapshot: () => id, apply: () => {}, run: () => {} });
    const b = mk('b'), a = mk('a');
    tm.fire(); hub.flush();
    expect(a.role).toBe('host');
    expect(b.role).toBe('guest');
  });

  test('works over a real BroadcastChannel too', async () => {
    const name = `senes-test-${Date.now()}`;
    let got = 0;
    const a = openLink<number, number>({ name, id: 'a', wait: 20, snapshot: () => 7, apply: () => {}, run: (n) => { got = n; } });
    await new Promise((r) => setTimeout(r, 60));
    let seen = 0;
    const b = openLink<number, number>({ name, id: 'b', wait: 20, snapshot: () => 0, apply: (s) => { seen = s; }, run: () => {} });
    await new Promise((r) => setTimeout(r, 80));
    expect(a.role).toBe('host');
    expect(b.role).toBe('guest');
    expect(seen).toBe(7);
    b.command(3);
    await new Promise((r) => setTimeout(r, 40));
    expect(got).toBe(3);
    a.close(); b.close();
  });
});

describe('senes over the link', () => {
  const silent = (): NoteTarget => ({ noteOn() {}, noteOff() {} });
  const rig = () => { let t = 0; const tr = new DawTransport({ song: lowTideSong(), now: () => t, target: silent, timer: manualTimer() }); return { tr, tick: (s: number) => { t += s; tr.scheduler.tick(); } }; };

  test('a guest window launches, mutes, edits and selects on the host, and sees it back', async () => {
    const hub = memoryHub(), tm = timers();
    const h = rig(), g = rig();
    const host = createDawLink({ transport: h.tr }, { id: 'a', port: hub.port, setTimeout: tm.setTimeout });
    hub.flush(); tm.fire();
    const guest = createDawLink({ transport: g.tr }, { id: 'b', port: hub.port, setTimeout: tm.setTimeout });
    hub.flush(); tm.fire();
    expect(host.role).toBe('host');
    expect(guest.role).toBe('guest');
    const m = guest.model();
    expect(m).toBe(guest.mirror);
    m.launchScene(3);
    m.setMute(1, true);
    m.setSelection({ cell: { t: 2, s: 3 } });
    m.edit({ loop: { start: 0, end: 16 } });
    hub.flush();
    await Promise.resolve(); hub.flush();
    expect(h.tr.running).toBe(true);
    expect(h.tr.muted[1]).toBe(true);
    expect(h.tr.selection.cell).toEqual({ t: 2, s: 3 });
    expect(h.tr.song.loop).toEqual({ start: 0, end: 16 });
    expect(m.running).toBe(true);
    expect(m.muted[1]).toBe(true);
    expect(m.song.loop).toEqual({ start: 0, end: 16 });
    // the guest's transport never played
    expect(g.tr.running).toBe(false);
    host.close(); guest.close();
  });

  test('commands outside the list are ignored', () => {
    const h = rig();
    runCommand(h.tr, { name: 'constructor' as never, args: [] });
    runCommand(h.tr, { name: 'setQuant', args: [8] });
    expect(h.tr.quant).toBe(8);
  });

  test('the playing window closes: the other takes the song over and keeps the clips going', async () => {
    const hub = memoryHub(), tm = timers();
    const h = rig(), g = rig();
    const host = createDawLink({ transport: h.tr }, { id: 'a', port: hub.port, setTimeout: tm.setTimeout });
    hub.flush(); tm.fire();
    const guest = createDawLink({ transport: g.tr }, { id: 'b', port: hub.port, setTimeout: tm.setTimeout });
    hub.flush(); tm.fire();
    h.tr.launchScene(3);
    h.tick(0.5);
    h.tr.setVolume(0, 0.3);
    host.close();
    hub.flush();
    await Promise.resolve();
    expect(guest.role).toBe('host');
    expect(guest.model()).toBe(g.tr);
    expect(g.tr.running).toBe(true);
    expect(g.tr.volume[0]).toBeCloseTo(0.3);
    g.tick(0.2);
    expect(g.tr.view().tracks.map((t) => t.playing?.scene ?? null)).toEqual([3, 3, 3, 3]);
    guest.close();
  });

  test('the mirror moves the playhead on between snapshots', () => {
    const h = rig();
    h.tr.play(0);
    h.tick(0.1);
    const s = stateOf(h.tr, 1000);
    let now = 1000;
    const g = createDawLink({ transport: rig().tr }, { id: 'z', port: memoryHub().port, setTimeout: () => {} }).mirror;
    (g as unknown as { now: () => number }).now = () => now;
    g.apply(s);
    const p0 = g.view().pos;
    now += 1000; // one second at 140 BPM
    expect(g.view().pos - p0).toBeCloseTo(140 / 60, 5);
  });
});

describe('layout', () => {
  test('saved layouts are checked field by field', () => {
    expect(parseLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout('{nope')).toEqual(DEFAULT_LAYOUT);
    const l = parseLayout(JSON.stringify({ split: true, orientation: 'row', ratio: 2, view: 'bogus', detail: true, detailRatio: 0.1 }));
    expect(l).toMatchObject({ split: true, orientation: 'row', ratio: 0.85, view: 'session', detail: true, detailRatio: 0.3 });
  });
  test('split, turn, swap, focus and detail', () => {
    let l = layoutReducer(DEFAULT_LAYOUT, { t: 'view', view: 'arrangement' });
    expect(l).toMatchObject({ view: 'arrangement', split: false });
    l = layoutReducer(l, { t: 'toggleSplit' });
    expect(l.split).toBe(true);
    expect(l.focus).toBe('arrangement');
    l = layoutReducer(l, { t: 'focusNext' });
    expect(l.focus).toBe('session');
    l = layoutReducer(l, { t: 'ratio', ratio: 0.3 });
    l = layoutReducer(l, { t: 'swap' });
    expect(panesOf(l)).toEqual(['arrangement', 'session']);
    expect(l.ratio).toBeCloseTo(0.7);
    expect(layoutReducer(l, { t: 'orientation' }).orientation).toBe('row');
    expect(layoutReducer(l, { t: 'detail' }).detail).toBe(true);
    expect(layoutReducer({ ...l, split: false }, { t: 'focusNext' }).focus).toBe(l.focus);
  });
});
