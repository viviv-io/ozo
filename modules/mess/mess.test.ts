// punup (code: mess): every move click-free on engage and release, on time against the transport, no NaN, under the
// limiter; the throws keep their tails; back to dry is quick; feedback is clamped; every transition runs bounded.
import { describe, expect, setDefaultTimeout, test } from 'bun:test';

// Sample-true runs of a whole rack: give each room when the machine is busy (other agents' builds).
setDefaultTimeout(30_000);
import { effectByType } from '../fx/effects/index';
import { GateDsp, REPEAT_DIVS } from './core';
import { FORGIVE, MessHost, type MessReply, engageBeat, releaseBeat } from './host';
import { BAR_CHOICES, CLAMPS, MESS_TRANSITIONS, MOVES, NOTE_BASE, keyLabel, messLookup, messMacros, messRack, moveForKey, moveForNote } from './rack';
import { freeClock } from './core';
import { Recorder, laneFromTakes } from './record';

const SR = 48000;
const BPM = 120;
const SPB = (60 / BPM) * SR; // samples per beat: 24000

function sine(n: number, hz: number, amp: number, at = 0): Float32Array {
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = amp * Math.sin((2 * Math.PI * hz * (i + at)) / SR);
  return o;
}

interface Run { l: Float32Array; r: Float32Array; replies: MessReply[] }

/** Drive a host block by block. `events` run at their frame (before that block). */
function drive(input: Float32Array, events: { frame: number; run: (h: MessHost, frame: number) => void }[], opts: { running?: boolean; host?: MessHost } = {}): Run & { host: MessHost } {
  const replies: MessReply[] = [];
  const h = opts.host ?? new MessHost(SR, (m) => replies.push(m));
  h.handle({ t: 'clock', bpm: BPM, running: opts.running ?? true, beat: 0, frame: 0 }, 0);
  const l = input.slice(), r = input.slice();
  const ev = [...events].sort((a, b) => a.frame - b.frame);
  for (let f = 0; f < l.length; f += 128) {
    while (ev.length && ev[0]!.frame <= f) ev.shift()!.run(h, f);
    h.process(l.subarray(f, f + 128), r.subarray(f, f + 128), Math.min(128, l.length - f), f);
  }
  return { l, r, replies, host: h };
}

const maxStep = (x: Float32Array, a: number, b: number): number => {
  let m = 0;
  for (let i = Math.max(1, a); i < Math.min(x.length, b); i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
};
const peak = (x: Float32Array, a = 0, b = x.length): number => { let m = 0; for (let i = a; i < b; i++) m = Math.max(m, Math.abs(x[i]!)); return m; };
const rms = (x: Float32Array, a: number, b: number): number => { let s = 0; for (let i = a; i < b; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, b - a)); };
const finite = (x: Float32Array): boolean => x.every((v) => Number.isFinite(v));

describe('the rack and its moves', () => {
  test('every slot type resolves, and every effect the owner listed is in the rack', () => {
    const look = messLookup(freeClock());
    const rack = messRack();
    for (const s of rack.slots) expect(look(s.type)).toBeDefined();
    const types = new Set(rack.slots.map((s) => s.type.replace('mess.throw.', '')));
    for (const t of ['filter', 'drivefilter', 'glitch', 'stretch', 'reverse', 'looper', 'delay', 'multitap', 'reverb', 'room', 'space', 'crush', 'chipcrush', 'distort', 'fold', 'phaser', 'chorus', 'bbd', 'cloud', 'width', 'compressor', 'limiter', 'beleb']) expect(types.has(t)).toBe(true);
  });

  test('every macro mapping points at a real slot and param (nobon would skip a wrong one silently)', () => {
    const look = messLookup(freeClock());
    const slots = new Map(messRack().slots.map((s) => [s.id, look(s.type)!]));
    for (const m of messMacros()) for (const map of m.mappings) {
      expect(slots.has(map.slot)).toBe(true);
      if (map.param !== '$mix') expect(slots.get(map.slot)!.params.some((p) => p.id === map.param)).toBe(true);
    }
  });

  test('pad axes and press settings only touch params no macro maps (so nobon never writes over them)', () => {
    const mapped = new Set(messMacros().flatMap((m) => m.mappings.map((x) => `${x.slot}.${x.param}`)));
    for (const mv of MOVES) for (const ax of [mv.x, mv.y]) if (ax && 'slot' in ax) expect(mapped.has(`${ax.slot}.${ax.param}`)).toBe(false);
    for (const mv of MOVES) for (const p of mv.press ?? []) expect(mapped.has(`${p.slot}.${p.param}`)).toBe(false);
  });

  test('16 moves on one row: number row 1 to =, then Shift 9 0 - =; the right side is the tape lane; notes from 36', () => {
    expect(MOVES.length).toBe(16);
    expect(MOVES.map(keyLabel)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', '⇧9', '⇧0', '⇧-', '⇧=']);
    const firstTape = MOVES.findIndex((m) => m.side === 'tape');
    expect(MOVES.slice(firstTape).every((m) => m.side === 'tape')).toBe(true);
    expect(moveForKey('Digit1', false)!.id).toBe('repeat');
    expect(moveForKey('Digit9', true)!.id).toBe('spin');
    expect(moveForNote(NOTE_BASE + 4)!.id).toBe('echo');
  });

  test('feedback and drive are clamped at the spec, so no path can push past them', () => {
    const look = messLookup(freeClock());
    for (const [type, params] of Object.entries(CLAMPS)) for (const [id, [lo, hi]] of Object.entries(params)) {
      const spec = look(type)!.params.find((p) => p.id === id)!;
      expect(spec.max).toBeLessThanOrEqual(hi); expect(spec.min).toBeGreaterThanOrEqual(lo);
    }
    expect(look('mess.throw.delay')!.params.find((p) => p.id === 'feedback')!.max).toBe(0.85);
    const h = new MessHost(SR);
    h.handle({ t: 'param', slot: 'tD', id: 'feedback', v: 1.5 }, 0);
    expect(h.rack.getParam('tD', 'feedback')).toBe(0.85);
  });
});

describe('quantise', () => {
  test('presses land on the next grid line, or on the one just passed within the forgiveness window', () => {
    expect(engageBeat(0.3, 1, true)).toBe(1);
    expect(engageBeat(1 + FORGIVE / 2, 1, true)).toBeCloseTo(1 + FORGIVE / 2);
    expect(engageBeat(5.2, 4, true)).toBe(8);
    expect(engageBeat(5.2, 4, false)).toBe(5.2); // free-running when the transport stops
    expect(engageBeat(5.2, 0, true)).toBe(5.2);
    expect(releaseBeat(2.1, true)).toBe(2.25);
    expect(releaseBeat(2.1, false)).toBe(2.1);
  });

  test('engage and release replies come back on the grid while the transport runs, at once when it does not', () => {
    const n = SPB * 4;
    const a = drive(sine(n, 110, 0.3), [
      { frame: Math.round(0.3 * SPB), run: (h, f) => h.handle({ t: 'press', move: 'gate' }, f) },
      { frame: Math.round(2.1 * SPB), run: (h, f) => h.handle({ t: 'release', move: 'gate' }, f) },
    ]);
    const eng = a.replies.find((m) => m.t === 'engaged') as { beat: number };
    const rel = a.replies.find((m) => m.t === 'released') as { beat: number };
    expect(eng.beat).toBe(1); expect(rel.beat).toBe(2.25);
    const b = drive(sine(n, 110, 0.3), [{ frame: Math.round(0.3 * SPB), run: (h, f) => h.handle({ t: 'press', move: 'gate' }, f) }], { running: false });
    const e2 = b.replies.find((m) => m.t === 'engaged') as { beat: number };
    expect(e2.beat).toBeGreaterThan(0.29); expect(e2.beat).toBeLessThan(0.32);
  });
});

describe('every move: click-free, finite, under the limiter', () => {
  // A low sine (small natural step) at a healthy level; then the step at engage and release must not be much worse
  // than the step while held or while dry. Crush and gate make edges on purpose, so they are held to their own held
  // step; the others also have to stay near the dry signal's step.
  const n = SPB * 6;
  for (const mv of MOVES) {
    test(`${mv.id}`, () => {
      const input = sine(n, 110, 0.4);
      const pressAt = Math.round(0.4 * SPB), releaseAt = Math.round(3.1 * SPB);
      const run = drive(input, [
        { frame: pressAt, run: (h, f) => h.handle({ t: 'press', move: mv.id }, f) },
        { frame: releaseAt, run: (h, f) => h.handle({ t: 'release', move: mv.id }, f) },
      ]);
      expect(finite(run.l) && finite(run.r)).toBe(true);
      expect(peak(run.l)).toBeLessThanOrEqual(10 ** (-1 / 20) * 1.012);
      expect(run.host.clips).toBe(0); expect(run.host.nan).toBe(0);
      const eng = (run.replies.find((m) => m.t === 'engaged') as { beat: number }).beat;
      const rel = (run.replies.find((m) => m.t === 'released') as { beat: number }).beat;
      expect(eng).toBe(1); expect(rel).toBe(3.25);
      const win = Math.round(0.02 * SR);
      const dry = maxStep(run.l, Math.round(0.05 * SPB), Math.round(0.9 * SPB));
      const held = maxStep(run.l, Math.round(2.0 * SPB), Math.round(3.0 * SPB));
      const atEng = maxStep(run.l, SPB - win, SPB + win);
      const atRel = maxStep(run.l, Math.round(3.25 * SPB) - win, Math.round(3.25 * SPB) + 4 * win);
      const bound = Math.max(dry, held) * 1.6 + 0.004;
      expect(atEng).toBeLessThanOrEqual(bound);
      expect(atRel).toBeLessThanOrEqual(bound);
    });
  }
});

describe('the moves do what they say', () => {
  test('beat repeat: the slice from the grid line loops, sample-true, on a sweep that never repeats', () => {
    // A chirp: every slice is different, so a loop shows as a match with the slice start.
    const n = SPB * 4;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.3 * Math.sin(2 * Math.PI * (100 + i / 400) * (i / SR));
    const run = drive(x, [{ frame: Math.round(0.6 * SPB), run: (h, f) => h.handle({ t: 'press', move: 'repeat' }, f) }]);
    const slice = REPEAT_DIVS[1].beats * SPB; // 1/8 = 12000 samples
    const start = SPB; // engaged on beat 1
    // Second pass, away from the 3 ms seams: output = the input of the first pass (allowing the limiter's 3 ms delay).
    const lat = Math.round(0.003 * SR);
    let err = 0, ref = 0;
    for (let i = 1000; i < slice - 1000; i++) { const y = run.l[start + slice + i + lat]!, want = x[start + i]!; err += (y - want) ** 2; ref += want ** 2; }
    expect(err / ref).toBeLessThan(0.02);
  });

  test('the gate is locked to the beat: open for the first half of each 1/16, closed for the rest', () => {
    expect(GateDsp.at(0, 0.25, 0.5, 1)).toBe(1);
    expect(GateDsp.at(0.13, 0.25, 0.5, 1)).toBe(0);
    expect(GateDsp.at(0.25, 0.25, 0.5, 1)).toBe(1);
    expect(GateDsp.at(0.13, 0.25, 0.5, 0.6)).toBeCloseTo(0.4);
  });

  test('echo throw: the tail rings on after release; back to dry cuts it within 80 ms', () => {
    const n = SPB * 6;
    const x = sine(n, 220, 0.4);
    x.fill(0, Math.round(2 * SPB)); // input stops at beat 2
    const a = drive(x, [
      { frame: Math.round(0.9 * SPB), run: (h, f) => h.handle({ t: 'press', move: 'echo' }, f) },
      { frame: Math.round(1.9 * SPB), run: (h, f) => h.handle({ t: 'release', move: 'echo' }, f) },
    ]);
    expect(rms(a.l, Math.round(3 * SPB), Math.round(3.5 * SPB))).toBeGreaterThan(0.01); // still ringing a beat after silence
    const b = drive(x, [
      { frame: Math.round(0.9 * SPB), run: (h, f) => h.handle({ t: 'press', move: 'echo' }, f) },
      { frame: Math.round(1.9 * SPB), run: (h, f) => h.handle({ t: 'release', move: 'echo' }, f) },
      { frame: Math.round(2.5 * SPB), run: (h, f) => h.handle({ t: 'dry' }, f) },
    ]);
    const cut = Math.round(2.5 * SPB + 0.08 * SR);
    expect(rms(b.l, cut, cut + SR / 4)).toBeLessThan(0.002);
  });

  test('verb throw keeps its tail; wash goes wet then comes back to dry', () => {
    const n = SPB * 6;
    const x = sine(n, 220, 0.4); x.fill(0, Math.round(2 * SPB));
    const a = drive(x, [
      { frame: Math.round(0.9 * SPB), run: (h, f) => h.handle({ t: 'press', move: 'verb' }, f) },
      { frame: Math.round(1.9 * SPB), run: (h, f) => h.handle({ t: 'release', move: 'verb' }, f) },
    ]);
    expect(rms(a.l, Math.round(2.5 * SPB), Math.round(3 * SPB))).toBeGreaterThan(0.005);
    const w = drive(sine(n, 220, 0.4), [
      { frame: Math.round(0.9 * SPB), run: (h, f) => h.handle({ t: 'press', move: 'wash' }, f) },
      { frame: Math.round(3.9 * SPB), run: (h, f) => h.handle({ t: 'release', move: 'wash' }, f) },
    ]);
    // Back to dry: a beat and a half after the release the output tracks the dry sine again (tail aside).
    const dry = sine(n, 220, 0.4);
    const a0 = Math.round(5.5 * SPB), a1 = Math.round(5.9 * SPB);
    let c = 0, e = 0;
    for (let i = a0; i < a1; i++) { c += w.l[i]! * dry[i - Math.round(0.003 * SR)]!; e += dry[i]! ** 2; }
    expect(c / e).toBeGreaterThan(0.6);
  });

  test('tape stop falls silent while held and comes back after release', () => {
    const n = SPB * 8;
    const run = drive(sine(n, 220, 0.4), [
      { frame: Math.round(0.9 * SPB), run: (h, f) => h.handle({ t: 'press', move: 'stop' }, f) },
      { frame: Math.round(4.9 * SPB), run: (h, f) => h.handle({ t: 'release', move: 'stop' }, f) },
    ]);
    expect(rms(run.l, Math.round(3.5 * SPB), Math.round(4.5 * SPB))).toBeLessThan(0.01);
    expect(rms(run.l, Math.round(6.5 * SPB), Math.round(7.5 * SPB))).toBeGreaterThan(0.2);
  });

  test('two moves stack (repeat over a low sweep), and the speed nudge rides the tape without breaking it', () => {
    const n = SPB * 5;
    const run = drive(sine(n, 110, 0.4), [
      { frame: Math.round(0.4 * SPB), run: (h, f) => h.handle({ t: 'press', move: 'low' }, f) },
      { frame: Math.round(1.4 * SPB), run: (h, f) => h.handle({ t: 'press', move: 'repeat' }, f) },
      { frame: Math.round(2.0 * SPB), run: (h, f) => { h.handle({ t: 'press', move: 'scrub' }, f); h.handle({ t: 'macro', id: 'p.nudge', v: 0 }, f); } },
      { frame: Math.round(3.4 * SPB), run: (h, f) => { for (const m of ['low', 'repeat', 'scrub']) h.handle({ t: 'release', move: m }, f); } },
    ]);
    expect(finite(run.l)).toBe(true); expect(run.host.clips).toBe(0);
    expect(run.host.isHeld('low')).toBe(false);
  });

  test('hot input (+12 dB noise) with every move held at once stays under the ceiling', () => {
    const n = SPB * 3;
    const x = new Float32Array(n);
    let s = 7; for (let i = 0; i < n; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; x[i] = ((s >>> 0) / 4294967296 * 2 - 1) * 3.5; }
    const run = drive(x, MOVES.map((m) => ({ frame: 256, run: (h: MessHost, f: number) => h.handle({ t: 'press', move: m.id }, f) })), { running: false });
    expect(finite(run.l)).toBe(true);
    expect(peak(run.l, SR / 10)).toBeLessThanOrEqual(10 ** (-1 / 20) * 1.012);
  });
});

describe('transitions (nobon at the heart)', () => {
  test('every preset launches on the next bar, reaches full near its end, stays bounded and finite', () => {
    for (const t of MESS_TRANSITIONS) {
      const bars = 1;
      const n = SPB * (4 * bars + 6);
      let launched: { start: number; end: number } | null = null;
      const vals: number[] = [];
      const run = drive(sine(n, 110, 0.4), [{ frame: Math.round(0.5 * SPB), run: (h, f) => h.handle({ t: 'launch', transition: t.id, bars }, f) }]);
      for (const m of run.replies) { if (m.t === 'launched') launched = m; if (m.t === 'values') vals.push(m.values[t.macro] ?? 0); }
      expect(launched).toMatchObject({ start: 4, end: 4 + 4 * bars });
      expect(Math.max(...vals)).toBeGreaterThan(0.6);
      expect(finite(run.l)).toBe(true);
      expect(run.host.clips).toBe(0);
    }
    expect([...BAR_CHOICES]).toEqual([1, 2, 4, 8, 16]);
  }, 60000);

  test('riding the transition knob by hand moves its macro', () => {
    const h = new MessHost(SR);
    h.handle({ t: 'macro', id: 'x.slam', v: 0.7 }, 0);
    const l = new Float32Array(128), r = new Float32Array(128);
    h.process(l, r, 128, 0);
    expect(h.nobon.value('x.slam')).toBeCloseTo(0.7);
  });
});

describe('recorded performance', () => {
  test('punch-ins record on the 1/16 grid and replay every 8 bars; a tikit lane per move', () => {
    const rec = new Recorder({ bars: 8 });
    rec.arm(0);
    rec.event('repeat', true, 4.02);
    rec.event('repeat', false, 5.49);
    rec.event('gate', true, 30.9);
    rec.event('gate', false, 33.6); // past the 32-beat loop: wraps
    const takes = rec.takes();
    expect(takes).toContainEqual({ move: 'repeat', start: 4, end: 5.5 });
    expect(takes.find((t) => t.move === 'gate')!.start).toBe(31);
    // Replay: the events for a second cycle are the same beats plus 32.
    const ev = rec.schedule(32, 64);
    expect(ev).toContainEqual({ move: 'repeat', on: true, beat: 36 });
    expect(ev).toContainEqual({ move: 'repeat', on: false, beat: 37.5 });
    const lanes = laneFromTakes(takes, 8);
    const rep = lanes.find((l) => l.name === 'Repeat')!;
    expect(rep.rate).toBe('1/8'); expect(rep.length).toBe(64);
    expect(rep.steps![8]).toMatchObject({ on: true, note: NOTE_BASE });
  });
});

void effectByType;
