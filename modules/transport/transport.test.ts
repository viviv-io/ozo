// The transport core with fake contexts, media and sources: no browser, no sound.
import { describe, expect, test } from 'bun:test';
import { FADE_S, Transport, type GatedContext, type MediaLike, type TransportEnv, type TransportSource } from './core';

function clock() {
  let t = 0;
  const env: TransportEnv = { now: () => t, wait: async (ms) => { t += ms; } };
  return { env, advance: (ms: number) => { t += ms; } };
}
function fakeCtx(level = 0.2, name = 'Audio'): GatedContext & { events: [string, number, number][]; lvl: number; st: string; suspended: number; master: { gain: { value: number } } } {
  const events: [string, number, number][] = [];
  const mk = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime(v: number) { this.value = v; }, linearRampToValueAtTime(v: number) { this.value = v; } });
  const o = {
    raw: {}, events, meta: { name, kind: 'engine', where: 'Instruments' }, master: { gain: mk() }, lvl: level, st: 'running', suspended: 0, currentTime: 1,
    get state() { return o.st; }, level: () => o.lvl,
    gate: { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime(v: number, t: number) { events.push(['set', v, t]); o.gate.gain.value = v; }, linearRampToValueAtTime(v: number, t: number) { events.push(['ramp', v, t]); o.gate.gain.value = v; } } },
    async suspend() { o.st = 'suspended'; o.suspended++; }, async resume() { o.st = 'running'; },
  };
  return o as never;
}
function fakeMedia(): MediaLike & { plays: number } {
  const m = { paused: false, volume: 0.8, plays: 0, pause() { m.paused = true; }, play() { m.paused = false; m.plays++; } };
  return m;
}
function fakeSource(id: string, ctx?: object) {
  const s = { id, label: id, on: true, resumed: 0, panicked: 0, playing: () => s.on, pause: () => { s.on = false; }, resume: () => { s.on = true; s.resumed++; }, panic: () => { s.on = false; s.panicked++; }, owns: () => ctx };
  return s as TransportSource & { on: boolean; resumed: number; panicked: number };
}

describe('Transport', () => {
  test('stop fades each gate to silence (no click), suspends, and remembers; start resumes exactly that', async () => {
    const { env } = clock();
    const tr = new Transport(env);
    const a = fakeCtx(), b = fakeCtx(); b.st = 'suspended';
    tr.addContext(a); tr.addContext(b);
    const m = fakeMedia(); tr.addMedia(m);
    tr.refresh();
    expect(tr.get().mode).toBe('playing');
    expect(tr.get().count).toBe(2); // audio + media
    await tr.stop();
    expect(tr.get()).toMatchObject({ mode: 'stopped', count: 2 });
    expect(a.st).toBe('suspended'); expect(m.paused).toBe(true);
    // a ramp to 0 over FADE_S from the current value, never a jump
    expect(a.events.at(-1)).toEqual(['ramp', 0, 1 + FADE_S]);
    expect(m.volume).toBe(0.8); // the element's own volume is put back after the pause
    await tr.start();
    expect(a.st).toBe('running'); expect(b.st).toBe('suspended'); // b was not playing, stays asleep
    expect(m.paused).toBe(false); expect(m.plays).toBe(1);
    expect(a.events.at(-1)?.[0]).toBe('ramp'); expect(a.events.at(-1)?.[1]).toBe(1);
    expect(tr.get().mode).toBe('playing');
  });

  test('a source that was paused before Stop is not started by Start', async () => {
    const tr = new Transport(clock().env);
    const c = fakeCtx(0); tr.addContext(c);
    const on = fakeSource('radio'), off = fakeSource('other'); off.on = false;
    tr.addSource(on); tr.addSource(off);
    await tr.stop();
    expect(on.on).toBe(false);
    await tr.start();
    expect(on.resumed).toBe(1); expect(on.on).toBe(true);
    expect(off.resumed).toBe(0); expect(off.on).toBe(false);
  });

  test('a context owned by a source is not counted twice', async () => {
    const tr = new Transport(clock().env);
    const c = fakeCtx(); tr.addContext(c);
    tr.addSource(fakeSource('radio', c.raw as object));
    tr.refresh();
    expect(tr.get().names).toEqual(['radio']);
    expect(tr.get().count).toBe(1);
  });

  test('media routed through a context counts once', () => {
    const tr = new Transport(clock().env);
    const c = fakeCtx(); tr.addContext(c);
    const m = fakeMedia(); tr.addMedia(m); tr.routedMedia(m);
    tr.refresh();
    expect(tr.get().count).toBe(1);
  });

  test('silence is idle, not playing; sound that just stopped still counts for two seconds', () => {
    const k = clock();
    const tr = new Transport(k.env);
    const c = fakeCtx(0); tr.addContext(c);
    expect(tr.refresh().mode).toBe('idle');
    c.lvl = 0.3; expect(tr.refresh().mode).toBe('playing');
    c.lvl = 0; k.advance(1000); expect(tr.refresh().mode).toBe('playing');
    k.advance(1500); expect(tr.refresh().mode).toBe('idle');
  });

  test('master level is the RMS across running contexts, zero while stopped', async () => {
    const tr = new Transport(clock().env);
    const a = fakeCtx(0.3), b = fakeCtx(0.4); tr.addContext(a); tr.addContext(b);
    expect(tr.refresh().level).toBeCloseTo(0.5, 5);
    await tr.stop();
    expect(tr.get().level).toBe(0);
  });

  test('Panic cuts the gates at once, runs the hooks, panics sources, forgets what was playing', async () => {
    const tr = new Transport(clock().env);
    const c = fakeCtx(); tr.addContext(c);
    const s = fakeSource('radio'); tr.addSource(s);
    let hook = 0; tr.onPanic('keys', () => { hook++; });
    tr.addMedia(fakeMedia());
    await tr.panic();
    expect(c.events.find((e) => e[0] === 'set' && e[1] === 0)).toBeTruthy();
    expect(hook).toBe(1); expect(s.panicked).toBe(1);
    expect(c.st).toBe('suspended');
    expect(tr.get()).toMatchObject({ mode: 'stopped', count: 0 });
    await tr.start(); // nothing remembered: nothing comes back
    expect(s.resumed).toBe(0);
  });

  test('starting a sound while stopped ends the stopped state; our own settling does not', async () => {
    const k = clock();
    const tr = new Transport(k.env);
    const c = fakeCtx(); tr.addContext(c);
    await tr.stop();
    tr.adopt(); // right after stopping: ignored
    expect(tr.get().mode).toBe('stopped');
    k.advance(1000);
    c.st = 'running'; tr.adopt();
    expect(tr.get().mode).not.toBe('stopped');
    expect(c.events.at(-1)?.[0]).toBe('ramp'); // the gate comes back up, never a jump
  });

  test('toggle flips, a second stop is a no-op', async () => {
    const tr = new Transport(clock().env);
    tr.addContext(fakeCtx());
    await tr.toggle(); expect(tr.mode).toBe('stopped');
    await tr.stop(); expect(tr.mode).toBe('stopped');
    await tr.toggle(); expect(tr.mode).not.toBe('stopped');
  });

  test('subscribers hear changes only when something changed', async () => {
    const tr = new Transport(clock().env);
    tr.addContext(fakeCtx());
    let n = 0; tr.subscribe(() => { n++; });
    tr.refresh(); tr.refresh();
    expect(n).toBe(0);
    await tr.stop();
    expect(n).toBeGreaterThan(0);
  });

  test('the key: one press toggles, a quick second press is Panic', async () => {
    const k = clock();
    const tr = new Transport(k.env);
    const c = fakeCtx(); tr.addContext(c);
    const s = fakeSource('radio'); tr.addSource(s);
    await tr.press(); // stop (the fake clock moves on while the fade waits, so the next press is a new one)
    expect(tr.mode).toBe('stopped'); expect(s.panicked).toBe(0);
    k.advance(5000);
    await tr.press(); expect(tr.mode).not.toBe('stopped'); // start
    // two presses with no time between: stop, then panic
    const fast: TransportEnv = { now: () => 10_000, wait: async () => {} };
    const t2 = new Transport(fast);
    const s2 = fakeSource('radio'); t2.addSource(s2); t2.addContext(fakeCtx());
    await t2.press(); await t2.press();
    expect(s2.panicked).toBe(1);
    expect(t2.get()).toMatchObject({ mode: 'stopped', count: 0 });
  });

  test('master volume and mute land on every context stage; new contexts start there', () => {
    const tr = new Transport(clock().env);
    const a = fakeCtx(); tr.addContext(a);
    tr.setVolume(0.5);
    expect(a.master.gain.value).toBe(0.5);
    tr.setMuted(true); expect(a.master.gain.value).toBe(0); expect(tr.get().muted).toBe(true);
    const b = fakeCtx(); tr.addContext(b); expect(b.master.gain.value).toBe(0);
    tr.setMuted(false); expect(b.master.gain.value).toBe(0.5); expect(tr.get().volume).toBe(0.5);
    tr.setVolume(7); expect(tr.get().volume).toBe(1);
  });

  test('Locate lists what sounds with name, kind, where; solo silences the rest; mute toggles one', () => {
    const tr = new Transport(clock().env);
    const a = fakeCtx(0.2, 'wubuw'), b = fakeCtx(0.3, 'tabat'); tr.addContext(a); tr.addContext(b);
    tr.refresh();
    const rows = tr.locate();
    expect(rows.map((r) => r.name).sort()).toEqual(['tabat', 'wubuw']);
    expect(rows[0]).toMatchObject({ kind: 'engine', where: 'Instruments', muted: false, soloed: false });
    const ida = rows.find((r) => r.name === 'wubuw')!.id, idb = rows.find((r) => r.name === 'tabat')!.id;
    tr.soloRow(ida);
    expect(a.master.gain.value).toBe(1); expect(b.master.gain.value).toBe(0);
    expect(tr.locate().find((r) => r.id === ida)!.soloed).toBe(true);
    tr.soloRow(ida); expect(b.master.gain.value).toBe(1); // solo again clears it
    tr.muteRow(idb); expect(b.master.gain.value).toBe(0); expect(tr.locate().find((r) => r.id === idb)!.muted).toBe(true);
    tr.muteRow(idb); expect(b.master.gain.value).toBe(1);
    expect(tr.levelOf(ida)).toBeCloseTo(0.2, 5);
  });

  test('a named source shows once (its context is not listed again) and stops on its own', async () => {
    const tr = new Transport(clock().env);
    const c = fakeCtx(); tr.addContext(c);
    const s = fakeSource('radio', c.raw as object);
    (s as TransportSource).meta = () => ({ name: 'Deep and dubby', kind: 'radio station', where: 'Radio pop', pop: 'radio' });
    tr.addSource(s); tr.refresh();
    const rows = tr.locate();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Deep and dubby', kind: 'radio station', pop: 'radio', id: 'src:radio' });
    await tr.stopRow('src:radio');
    expect(s.panicked).toBe(1);
  });

  test('stopping one context fades it, suspends it and leaves the others playing', async () => {
    const tr = new Transport(clock().env);
    const a = fakeCtx(), b = fakeCtx(); tr.addContext(a); tr.addContext(b); tr.refresh();
    const id = tr.locate()[0]!.id;
    await tr.stopRow(id);
    const stopped = [a, b].filter((c) => c.st === 'suspended');
    expect(stopped).toHaveLength(1);
    expect([a, b].find((c) => c.st === 'running')).toBeTruthy();
  });

  test('Stop (endAll) ends everything, resets media to the start, remembers nothing, leaves the gates up', async () => {
    const tr = new Transport(clock().env);
    const c = fakeCtx(); tr.addContext(c);
    const s = fakeSource('radio'); tr.addSource(s);
    const m = fakeMedia() as MediaLike & { currentTime: number }; m.currentTime = 42; tr.addMedia(m);
    let hook = 0; tr.onPanic('keys', () => { hook++; });
    await tr.endAll();
    expect(s.panicked).toBe(1); expect(hook).toBe(1);
    expect(m.paused).toBe(true); expect(m.currentTime).toBe(0);
    expect(c.st).toBe('suspended');
    expect(c.events.at(-1)?.[0]).toBe('ramp'); expect(c.events.at(-1)?.[1]).toBe(1);
    expect(tr.get().mode).toBe('idle'); expect(tr.get().count).toBe(0);
    await tr.start(); // nothing to resume
    expect(s.resumed).toBe(0);
  });
});
