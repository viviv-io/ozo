// lopol's engine: the time maths, recording and the first loop setting the master, quantised starts and rounded
// lengths, the late-press grace, overdub with undo and redo, half, double and reverse, retro from the history, load,
// stop and play on the bar, and the tapes shelf.
import { describe, expect, test } from 'bun:test';
import { LopolEngine, MAX_TRACKS, type LopolReply, loopPos, nextBoundary, prevBoundary, roundLength, softClip, tempoFromLength } from './core';
import { TAPE_FORMATS, formatById, newTape, shelf } from './tapes';

const SR = 1000;
type Src = (f: number) => number;

function rig(tracks = 4) {
  const msgs: LopolReply[] = [];
  const e = new LopolEngine(SR, tracks, (m) => msgs.push(m));
  const outs = Array.from({ length: MAX_TRACKS }, () => [new Float32Array(128), new Float32Array(128)] as const);
  const heard: number[][] = Array.from({ length: MAX_TRACKS }, () => []);
  /** Run `frames` frames of main input `src` (by absolute frame). */
  const run = (frames: number, src: Src = () => 0) => {
    let left = frames;
    while (left > 0) {
      const n = Math.min(128, left);
      const l = new Float32Array(n), r = new Float32Array(n);
      for (let s = 0; s < n; s++) { l[s] = src(e.frame + s); r[s] = l[s]!; }
      e.process([l, r], [], outs, n);
      for (let t = 0; t < MAX_TRACKS; t++) for (let s = 0; s < n; s++) heard[t]!.push(outs[t]![0][s]!);
      left -= n;
    }
  };
  return { e, msgs, run, heard };
}
const ramp: Src = (f) => ((f % 1000) / 1000) * 0.5;

describe('time maths', () => {
  test('boundaries', () => {
    expect(nextBoundary(1001, 0, 500)).toBe(1500);
    expect(nextBoundary(1000, 0, 500)).toBe(1000);
    expect(prevBoundary(1499, 0, 500)).toBe(1000);
    expect(nextBoundary(7, 3, 0)).toBe(7);
  });
  test('lengths round to whole units, or a half or quarter when clearly shorter', () => {
    expect(roundLength(1900, 1000)).toBe(2000);
    expect(roundLength(2400, 1000)).toBe(2000);
    expect(roundLength(480, 1000)).toBe(500);
    expect(roundLength(260, 1000)).toBe(250);
    expect(roundLength(1234, 0)).toBe(1234);
  });
  test('a free loop gets bars and a tempo near 120', () => {
    expect(tempoFromLength(2 * 44100, 44100)).toEqual({ bars: 1, bpm: 120 });
    expect(tempoFromLength(8 * 44100, 44100)).toEqual({ bars: 4, bpm: 120 });
    const t = tempoFromLength(3.3 * 48000, 48000);
    expect(t.bpm).toBeGreaterThanOrEqual(70); expect(t.bpm).toBeLessThanOrEqual(180);
  });
  test('loop positions wrap both ways; soft clip stays bounded', () => {
    expect(loopPos(1050, 1000, 100)).toBe(50);
    expect(loopPos(950, 1000, 100)).toBe(50);
    expect(softClip(0.5)).toBe(0.5);
    expect(softClip(50)).toBeLessThanOrEqual(2);
    expect(softClip(-50)).toBeGreaterThanOrEqual(-2);
  });
});

describe('recording and the master', () => {
  test('the first loop sets the length in free mode and plays back in phase', () => {
    const { e, run, heard, msgs } = rig();
    run(300, ramp);
    e.handle({ t: 'rec', i: 0 });
    expect(e.tracks[0]!.state).toBe('recording');
    run(2000, ramp);
    e.handle({ t: 'rec', i: 0 });
    const t = e.tracks[0]!;
    expect(t.state).toBe('playing');
    expect(t.len).toBe(2000);
    expect(t.anchor).toBe(300);
    expect(e.master?.len).toBe(2000);
    expect(msgs.some((m) => m.t === 'master')).toBe(true);
    run(2000, () => 0);
    // a frame well past the seam plays what was recorded at the same place in the loop
    const f = 2300 + 500; // loop position 500 -> recorded at frame 800
    expect(heard[0]![f]!).toBeCloseTo(ramp(800), 3);
  });
  test('with a master, a second track starts on the next bar and its length rounds to bars', () => {
    const { e, run } = rig();
    e.handle({ t: 'rec', i: 0 }); run(2000, ramp); e.handle({ t: 'rec', i: 0 }); // master: 2000 frames
    const bar = 2000 / e.master!.bars;
    run(Math.round(bar * 0.4)); // off the bar line
    e.handle({ t: 'rec', i: 1 });
    const t = e.tracks[1]!;
    expect(t.state).toBe('armed');
    expect((t.recAt - e.master!.anchor) % bar).toBe(0);
    run(t.recAt - e.frame + Math.round(bar * 1.9));
    expect(t.state).toBe('recording');
    e.handle({ t: 'rec', i: 1 });
    run(Math.round(bar * 0.2));
    expect(t.state).toBe('playing');
    expect(t.len).toBe(Math.round(bar * 2));
    expect(t.anchor).toBe(t.recStart);
  });
  test('a press just after the bar line starts on that bar, from the history', () => {
    const { e, run } = rig();
    e.handle({ t: 'rec', i: 0 }); run(2000, ramp); e.handle({ t: 'rec', i: 0 });
    const bar = 2000 / e.master!.bars;
    run(Math.round(bar) - (e.frame - e.master!.anchor) % Math.round(bar) + 20, ramp); // 20 frames after a bar line
    e.handle({ t: 'rec', i: 1 });
    const t = e.tracks[1]!;
    expect(t.state).toBe('recording');
    expect(t.recStart).toBe(e.frame - 20);
  });
  test('quantise off: a free length even with a master', () => {
    const { e, run } = rig();
    e.handle({ t: 'rec', i: 0 }); run(2000, ramp); e.handle({ t: 'rec', i: 0 });
    e.handle({ t: 'sync', sync: { mode: 'free', quant: 'off' } });
    e.handle({ t: 'rec', i: 1 }); run(777, ramp); e.handle({ t: 'rec', i: 1 });
    expect(e.tracks[1]!.len).toBe(777);
  });
  test('transport mode: the page\'s grid sets the bar', () => {
    const { e, run } = rig();
    e.handle({ t: 'sync', sync: { mode: 'transport', quant: 'bar', barFrames: 500, origin: 0 } });
    run(130);
    e.handle({ t: 'rec', i: 0 });
    expect(e.tracks[0]!.recAt).toBe(500);
    run(370 + 980, ramp);
    e.handle({ t: 'rec', i: 0 }); run(40);
    expect(e.tracks[0]!.len).toBe(1000);
    expect(e.master).toBeNull();
  });
});

describe('overdub, undo, redo, half, double, reverse', () => {
  test('overdub adds the input; undo takes it back, redo puts it again', () => {
    const { e, run } = rig();
    e.handle({ t: 'sync', sync: { mode: 'free', quant: 'off' } });
    e.handle({ t: 'rec', i: 0 }); run(1000, () => 0.25); e.handle({ t: 'rec', i: 0 });
    const t = e.tracks[0]!;
    e.handle({ t: 'rec', i: 0 }); expect(t.state).toBe('overdub');
    run(1000, () => 0.25);
    e.handle({ t: 'rec', i: 0 }); expect(t.state).toBe('playing');
    expect(t.l![500]).toBeCloseTo(0.5, 5);
    e.handle({ t: 'undo', i: 0 });
    expect(t.l![500]).toBeCloseTo(0.25, 5);
    e.handle({ t: 'redo', i: 0 });
    expect(t.l![500]).toBeCloseTo(0.5, 5);
    expect(t.snapshot().undo).toBeGreaterThan(0);
  });
  test('undo of the first recording empties the track and the master goes', () => {
    const { e, run } = rig();
    e.handle({ t: 'rec', i: 0 }); run(800, ramp); e.handle({ t: 'rec', i: 0 });
    e.handle({ t: 'undo', i: 0 });
    expect(e.tracks[0]!.state).toBe('empty');
    expect(e.master).toBeNull();
    e.handle({ t: 'redo', i: 0 });
    expect(e.tracks[0]!.len).toBe(800);
    expect(e.master?.len).toBe(800);
  });
  test('half and double change the span; an overdub after double writes both copies for real', () => {
    const { e, run } = rig();
    e.handle({ t: 'sync', sync: { mode: 'free', quant: 'off' } });
    e.handle({ t: 'rec', i: 0 }); run(1000, ramp); e.handle({ t: 'rec', i: 0 });
    const t = e.tracks[0]!;
    e.handle({ t: 'half', i: 0 }); expect(t.span).toBe(500);
    e.handle({ t: 'double', i: 0 }); e.handle({ t: 'double', i: 0 }); expect(t.span).toBe(2000);
    e.handle({ t: 'rec', i: 0 }); expect(t.len).toBe(2000); expect(t.l![1500]).toBeCloseTo(t.l![500]!, 6);
    e.handle({ t: 'rec', i: 0 });
    e.handle({ t: 'undo', i: 0 }); expect(t.span).toBe(2000); expect(t.len).toBe(1000);
  });
  test('reverse plays the loop backwards, in phase', () => {
    const { e, run, heard } = rig();
    e.handle({ t: 'sync', sync: { mode: 'free', quant: 'off' } });
    e.handle({ t: 'rec', i: 0 }); run(1000, ramp); e.handle({ t: 'rec', i: 0 });
    e.handle({ t: 'reverse', i: 0 });
    run(1000);
    // frame 1000 + 100 -> position 100 -> reversed reads 899, recorded at frame 899
    expect(heard[0]![1100]!).toBeCloseTo(ramp(899), 3);
  });
});

describe('play, stop, mute, clear', () => {
  test('stop and play land on the bar; mute ramps the sound out', () => {
    const { e, run, heard } = rig();
    e.handle({ t: 'rec', i: 0 }); run(2000, () => 0.5); e.handle({ t: 'rec', i: 0 });
    const bar = 2000 / e.master!.bars;
    run(Math.round(bar / 3), () => 0);
    e.handle({ t: 'stop', i: 0 });
    expect(e.tracks[0]!.state).toBe('playing');
    run(Math.round(bar), () => 0);
    expect(e.tracks[0]!.state).toBe('stopped');
    e.handle({ t: 'play', i: 0 });
    run(Math.round(bar) + 200, () => 0);
    expect(e.tracks[0]!.state).toBe('playing');
    e.handle({ t: 'mute', i: 0 });
    run(300);
    expect(Math.abs(heard[0]!.at(-1)!)).toBeLessThan(1e-3);
  });
  test('clear is undoable; clearing everything drops the master', () => {
    const { e, run } = rig();
    e.handle({ t: 'rec', i: 0 }); run(800, ramp); e.handle({ t: 'rec', i: 0 });
    e.handle({ t: 'clear', i: 0 });
    expect(e.master).toBeNull();
    e.handle({ t: 'undo', i: 0 });
    expect(e.tracks[0]!.len).toBe(800);
  });
  test('track count stays 4 to 8', () => {
    const { e } = rig(2);
    expect(e.count).toBe(4);
    e.handle({ t: 'tracks', n: 12 }); expect(e.count).toBe(8);
  });
});

describe('retro, load and dump', () => {
  test('retro takes the last bars ending on the bar line just gone, and plays in phase', () => {
    const { e, run } = rig();
    e.handle({ t: 'sync', sync: { mode: 'transport', quant: 'bar', barFrames: 500, origin: 0 } });
    run(3210, ramp);
    e.handle({ t: 'retro', i: 2, bars: 2 });
    const t = e.tracks[2]!;
    expect(t.state).toBe('playing');
    expect(t.len).toBe(1000);
    expect(t.anchor).toBe(2000);
    expect(t.l![100]).toBeCloseTo(ramp(2100), 5);
  });
  test('retro says so when the history is too short', () => {
    const { e, run, msgs } = rig();
    run(100, ramp);
    e.handle({ t: 'retro', i: 0, seconds: 30 });
    expect(e.tracks[0]!.state).toBe('empty');
    expect(msgs.some((m) => m.t === 'info')).toBe(true);
  });
  test('load trims a snapshot to whole bars ending on a bar line; dump gives the span back', () => {
    const { e, msgs, run } = rig();
    e.handle({ t: 'sync', sync: { mode: 'transport', quant: 'bar', barFrames: 500, origin: 0 } });
    run(256);
    const l = new Float32Array(1700).map((_, k) => k / 1700);
    e.handle({ t: 'load', i: 1, l, r: l, endFrame: 2100, bars: 2 });
    const t = e.tracks[1]!;
    expect(t.len).toBe(1000);
    expect(t.anchor).toBe(1000);
    expect(t.l![0]).toBeCloseTo(600 / 1700, 5);
    e.handle({ t: 'dump', i: 1, id: 7 });
    const d = msgs.find((m) => m.t === 'dump');
    expect(d && d.t === 'dump' && d.span === 1000 && d.id === 7).toBe(true);
  });
});

describe('tapes', () => {
  test('four formats, each with a character rack from our own effects', () => {
    expect(TAPE_FORMATS.map((f) => f.id)).toEqual(['clean', 'warm4', 'worn', 'digital']);
    const types = new Set(TAPE_FORMATS.flatMap((f) => f.rack.slots.map((s) => s.type)));
    for (const t of types) expect(['drive', 'bbd', 'crush', 'looper', 'filter']).toContain(t);
    expect(formatById('nope').id).toBe('clean');
  });
  test('up to 8 tapes; names; eject; erase moves to Rejected and never deletes; restore', () => {
    let s = shelf.empty();
    for (let i = 0; i < 9; i++) s = shelf.add(s, newTape(`t${i}`, 'warm4', i));
    expect(shelf.live(s).length).toBe(8);
    s = shelf.rename(s, 't0', 'Night bass');
    expect(s.tapes.find((t) => t.id === 't0')!.name).toBe('Night bass');
    s = shelf.load(s, 't1');
    expect(s.loaded).toBe('t1');
    s = shelf.eject(s);
    expect(s.loaded).toBeNull();
    s = shelf.erase(s, 't1');
    expect(shelf.live(s).some((t) => t.id === 't1')).toBe(false);
    expect(shelf.rejected(s).map((t) => t.id)).toEqual(['t1']);
    expect(s.tapes.length).toBe(8);
    s = shelf.restore(s, 't1');
    expect(shelf.rejected(s).length).toBe(0);
    expect(shelf.parse(JSON.parse(JSON.stringify(s))).tapes.length).toBe(8);
    expect(shelf.parse({ tapes: [{ id: '../x', name: 1 }] }).tapes.length).toBe(0);
  });
});

describe('keys', () => {
  test('lopol\'s Option keys clash with nothing in ozo, and no browser or system chord', async () => {
    const { createRegistry } = await import('../shortcuts/registry');
    const { RESERVED } = await import('../shortcuts/reserved');
    const { ozoCommands, KEYBOARD_SCOPES } = await import('../shortcuts/ozo');
    const { lopolCommands } = await import('./keys');
    const noop = () => {};
    const r = createRegistry({ mac: true, reserved: RESERVED, keyboardScopes: KEYBOARD_SCOPES });
    r.register(ozoCommands({ toggleHud: noop, collapseHud: noop, toggleSheet: noop, openSheet: noop, openPalette: noop, openShortcuts: noop, toggleDocks: noop, cleanView: noop, toggleCapture: noop, foldCapture: noop }));
    const mine = lopolCommands({ toggle: noop, fold: noop, open: () => true, rec: noop, playStop: noop, undo: noop, redo: noop, clear: noop, mute: noop, reverse: noop, half: noop, double: noop, retro: noop, save: noop, select: noop, playAll: noop, stopAll: noop });
    r.register(mine);
    const ids = new Set(mine.map((c) => c.id));
    for (const c of mine) expect(r.keysOf(c.id).length).toBe(c.keys?.length ?? 0);
    expect(r.conflicts().filter((c) => ids.has(c.a) || ids.has(c.b))).toEqual([]);
    expect(mine.flatMap((c) => c.keys ?? []).every((k) => k.startsWith('Alt+'))).toBe(true);
  });
});
