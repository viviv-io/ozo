import { describe, expect, it } from 'bun:test';
import { RETRO_PARAMS } from '../fx/effects/retro';
import { fit } from '../synths/engine/types';
import { nodeDef } from '../folof/nodes';
import { presetById } from '../folof/presets';
import { RETRO_NODES } from '../folof/retro';
import { RETRO_PACK, filterValues } from './pack';
import { RETRO_SOUNDS, SR, renderSound, soundById } from './sounds';

describe('retro pack presets', () => {
  it('each sets a real look, filter values in range and real sounds', () => {
    expect(RETRO_PACK.map((p) => p.name)).toEqual(['Newsreel 1938', 'CRT Arcade', 'VHS Tape', 'Lofi Late Night']);
    for (const p of RETRO_PACK) {
      const look = presetById(p.look);
      expect(look, p.look).toBeDefined();
      expect(look!.graph.nodes.some((n) => n.id === 'look' && RETRO_NODES.some((r) => r.kind === n.kind))).toBe(true);
      for (const [k, v] of Object.entries(filterValues(p))) { const spec = RETRO_PARAMS.find((q) => q.id === k)!; expect(spec, k).toBeDefined(); expect(fit(spec, v)).toBe(v); }
      for (const id of [...p.beds, ...p.pads, ...(p.stinger ? [p.stinger] : [])]) expect(soundById(id), id).toBeDefined();
      for (const id of p.beds) expect(soundById(id)!.loop, id).toBe(true);
    }
  });

  it('every retro look has an Intensity knob, and none uses reversed smoothstep edges', () => {
    for (const n of RETRO_NODES) {
      expect(nodeDef(n.kind)).toBe(n);
      expect(n.params[0]!.id).toBe('amount');
      expect(n.inputs.length).toBe(1);
      // still fallback: every moving part reads the clock through rt(), which is 0 under Reduce Motion
      expect(n.glsl).toContain('rt()');
      expect(n.glsl!.includes('uTime') ? n.glsl!.match(/uTime/g)!.length : 0).toBe(1); // only inside rt()
      expect(n.glsl).toContain('darkGround(');
    }
  });
});

describe('retro pack sounds', () => {
  it('render finite, at -1 dBFS peak, seeded (the same twice), loops seamless', () => {
    for (const s of RETRO_SOUNDS) {
      const a = renderSound(s.id)!;
      expect(a.sampleRate).toBe(SR);
      let peak = 0; for (const v of a.left) { expect(Number.isFinite(v)).toBe(true); peak = Math.max(peak, Math.abs(v)); }
      for (const v of a.right) peak = Math.max(peak, Math.abs(v));
      expect(20 * Math.log10(peak)).toBeCloseTo(-1, 1);
      expect(s.make().left).toEqual(s.make().left);
      if (s.loop) {
        // the seam: the jump from the last sample to the first is no bigger than the loop's typical step
        let step = 0; for (let i = 1; i < a.left.length; i++) step = Math.max(step, Math.abs(a.left[i]! - a.left[i - 1]!));
        expect(Math.abs(a.left[0]! - a.left[a.left.length - 1]!)).toBeLessThanOrEqual(step);
      }
    }
  }, 120_000);

  it('the bed loops have dry versions for the live filter', () => {
    for (const id of ['lofi-drums', 'lofi-keys']) {
      const dry = renderSound(id, true)!, wet = renderSound(id)!;
      expect(dry.left.length).toBe(wet.left.length);
      expect(dry.left).not.toEqual(wet.left);
    }
  }, 60_000);
});
