import { describe, expect, it } from 'bun:test';
import { effectByType } from './effects/index';
import { CURVE_NAMES, type MacroTarget, Nobon, PERFORMANCE_MACROS, STAGE_TRANSITIONS, curve, stageMacros, stageRack, streamCommand, transitionById } from './macro';
import { FxRack } from './rack';
import { BLOCK, SR, finite, maxSecondDiff, peak, sine } from './testkit';
import { TRANSITIONS } from '../moods/model';

/** A target that records every set, resolving specs from the stage rack. */
function recorder() {
  const rack = new FxRack(SR, effectByType);
  rack.load(stageRack(effectByType));
  const sets: { slot: string; id: string; v: number }[] = [];
  const target: MacroTarget = {
    setParam: (slot, id, v) => { sets.push({ slot, id, v }); rack.setParam(slot, id, v); },
    setMix: (slot, v) => { sets.push({ slot, id: '$mix', v }); rack.setMix(slot, v); },
    defOf: (slot) => rack.defOf(slot),
  };
  const last = (slot: string, id: string) => [...sets].reverse().find((s) => s.slot === slot && s.id === id)?.v;
  return { rack, target, sets, last };
}

describe('nobon curves', () => {
  it('every named curve runs 0 to 1, monotonic (bell excepted)', () => {
    for (const n of CURVE_NAMES) {
      if (n === 'bell') { expect(curve(n, 0.5)).toBeCloseTo(1, 6); expect(curve(n, 1)).toBeCloseTo(0, 6); continue; }
      expect(curve(n, 1)).toBeCloseTo(1, 6);
      if (n !== 'step') expect(curve(n, 0)).toBeCloseTo(0, 6);
      let prev = -1;
      for (let i = 0; i <= 100; i++) { const v = curve(n, i / 100); expect(v).toBeGreaterThanOrEqual(prev - 1e-12); prev = v; }
    }
  });
  it('drawn curves interpolate their points', () => {
    expect(curve({ points: [0, 1, 0] }, 0.25)).toBeCloseTo(0.5, 6);
    expect(curve({ points: [0, 1, 0] }, 0.5)).toBeCloseTo(1, 6);
  });
});

describe('nobon stage', () => {
  it('every built-in mapping points at a real slot and param, in range', () => {
    const { rack } = recorder();
    for (const m of stageMacros()) for (const map of m.mappings) {
      const def = rack.defOf(map.slot);
      expect(def).toBeDefined();
      if (map.param === '$mix') continue;
      const spec = def!.params.find((p) => p.id === map.param);
      expect(spec).toBeDefined();
      for (const v of [map.from, map.to]) { expect(v).toBeGreaterThanOrEqual(spec!.min); expect(v).toBeLessThanOrEqual(spec!.max); }
    }
  });

  it('transitions match the moods module, and each has its macro', () => {
    const ids = new Set(stageMacros().map((m) => m.id));
    for (const t of Object.values(TRANSITIONS)) {
      const mine = transitionById(t.id)!;
      expect(mine.bars).toBe(t.bars); expect(mine.shape).toBe(t.shape); expect(mine.release).toBe(t.release);
    }
    for (const t of STAGE_TRANSITIONS) expect(ids.has(t.macro)).toBe(true);
    for (const p of PERFORMANCE_MACROS) expect(ids.has(p)).toBe(true);
  });

  it('a log param moves evenly in its control space (cutoff sweeps by octaves)', () => {
    const r = recorder();
    const n = new Nobon(r.target, stageMacros());
    n.set('filter-drop', 0.5); n.tick(0);
    const mid = r.last('lp', 'cutoff')!;
    // scurve(0.5) = 0.5, so half way in log space between 20000 and 250: sqrt(20000*250) ~ 2236
    expect(mid).toBeGreaterThan(2100); expect(mid).toBeLessThan(2400);
  });

  it('moves on the same param add up and clamp', () => {
    const r = recorder();
    const n = new Nobon(r.target, stageMacros());
    n.set('riser', 1); n.set('space', 1); n.set('washout', 1); n.tick(0);
    expect(r.last('verb', '$mix')).toBe(1);
  });

  it('ramps are beat-accurate and end where their release says', () => {
    const r = recorder();
    const n = new Nobon(r.target, stageMacros());
    const t = transitionById('riser')!; // 8 bars, exp, snap
    const { start, end } = n.launch(t, 3, { quantize: 1 });
    expect(start).toBe(4); expect(end).toBe(36);
    n.tick(3.9); expect(n.value('riser')).toBe(0);
    n.tick(20); expect(n.value('riser')).toBeCloseTo(curve('exp', 0.5), 9);
    n.tick(35.999); expect(n.value('riser')).toBeGreaterThan(0.99);
    n.tick(36); expect(n.value('riser')).toBe(0); // snap on the downbeat
    // washout returns over a bar
    n.launch(transitionById('washout')!, 40);
    n.tick(72); expect(n.value('washout')).toBeCloseTo(1, 6);
    n.tick(74); expect(n.value('washout')).toBeCloseTo(0.5, 6);
    n.tick(76); expect(n.value('washout')).toBe(0);
    // drop-in holds at its end (open)
    n.launch(transitionById('drop-in')!, 80);
    n.tick(80); expect(n.value('filter-drop')).toBe(1);
    n.tick(90); expect(n.value('filter-drop')).toBe(0);
  });

  it('pads hold and snap back smoothly', () => {
    const r = recorder();
    const n = new Nobon(r.target, stageMacros());
    n.set('crush-out', 0.2);
    n.hold('crush-out'); n.tick(1); expect(n.value('crush-out')).toBe(1);
    n.release('crush-out', 2);
    n.tick(2.125); expect(n.value('crush-out')).toBeGreaterThan(0.2); expect(n.value('crush-out')).toBeLessThan(1);
    n.tick(2.3); expect(n.value('crush-out')).toBeCloseTo(0.2, 9);
  });

  it('modulation: loop, bounce and seeded random stay in range and repeat for a seed', () => {
    const n = new Nobon(recorder().target, stageMacros());
    for (const mode of ['loop', 'bounce', 'random'] as const) {
      n.modulate('space', { mode, beats: 4, depth: 0.8, seed: 7 });
      const a: number[] = [];
      for (let b = 0; b < 32; b += 0.25) { n.tick(b); a.push(n.value('space')); }
      expect(Math.min(...a)).toBeGreaterThanOrEqual(0); expect(Math.max(...a)).toBeLessThanOrEqual(0.8 + 1e-9);
      const again: number[] = [];
      for (let b = 0; b < 32; b += 0.25) { n.tick(b); again.push(n.value('space')); }
      expect(again).toEqual(a);
    }
  });

  it('stream commands launch the moods.json transitions on their bar grid', () => {
    const n = new Nobon(recorder().target, stageMacros());
    expect(streamCommand(n, 'build', 5)).toEqual({ transition: 'riser', start: 16, end: 48 });
    expect(streamCommand(n, 'drop', 5)).toEqual({ transition: 'filter-drop', start: 8, end: 12 });
    expect(streamCommand(n, 'rewind', 5)!.transition).toBe('tape-stop');
    expect(streamCommand(n, 'nope', 5)).toBeNull();
  });

  it('state round-trips as JSON', () => {
    const n = new Nobon(recorder().target, stageMacros());
    n.set('grit', 0.4); n.modulate('space', { mode: 'bounce', beats: 8, depth: 0.5 });
    const m = new Nobon(recorder().target);
    m.load(JSON.parse(JSON.stringify(n.state())));
    expect(m.state()).toEqual(n.state());
  });

  it('a whole transition through the real stage rack is bounded, finite and click-free', () => {
    const r = recorder();
    const n = new Nobon(r.target, stageMacros());
    const bpm = 140, spb = (60 / bpm) * SR;
    for (const t of STAGE_TRANSITIONS) {
      n.reset(); r.rack.load(stageRack(effectByType));
      n.launch(t, 0, { bars: 1 });
      const len = Math.ceil(spb * 4 * 2.5);
      const l = sine(len, 220, 0.4), rr = l.slice();
      for (let i = 0; i < len; i += BLOCK) {
        for (let k = 0; k < BLOCK; k += 32) n.tick((i + k) / spb);
        r.rack.process(l.subarray(i, i + BLOCK), rr.subarray(i, i + BLOCK), Math.min(BLOCK, len - i));
      }
      expect(finite(l) && finite(rr)).toBe(true);
      expect(Math.max(peak(l), peak(rr))).toBeLessThan(2);
      // Crush, tape stop and drive change the waveform on purpose; for the smooth ones, no step larger than a
      // tenth of the amplitude between samples' slopes.
      if (!['crush-out', 'tape-stop'].includes(t.id)) expect(maxSecondDiff(l)).toBeLessThan(0.1);
    }
  }, 120_000);
});
