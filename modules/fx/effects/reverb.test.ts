import { describe, expect, it } from 'bun:test';
import { OnePole } from '../core';
import { SR, cpuPercent, effectContract, finite, impulse, make, maxSecondDiff, maxed, noise, peak, rms, run, sine } from '../testkit';
import { FDN_LENGTHS, REVERB } from './reverb';

effectContract(REVERB);

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** Energy of a tone at `hz` in x (Goertzel), normalised per sample. */
function tone(x: Float32Array, hz: number): number {
  const w = (2 * Math.PI * hz) / SR, c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (const v of x) { const s0 = v + c * s1 - s2; s2 = s1; s1 = s0; }
  return (s1 * s1 + s2 * s2 - c * s1 * s2) / (x.length * x.length);
}
/** RT60 from an impulse response: Schroeder backward integration, line through the -5 to -25 dB span, times 3. */
function rt60(ir: Float32Array): number {
  const edc = new Float64Array(ir.length);
  let acc = 0; for (let i = ir.length - 1; i >= 0; i--) { acc += ir[i]! * ir[i]!; edc[i] = acc; }
  const db = (i: number) => 10 * Math.log10(edc[i]! / edc[0]!);
  let t5 = -1, t25 = -1;
  for (let i = 0; i < ir.length; i++) { const d = db(i); if (t5 < 0 && d <= -5) t5 = i; if (d <= -25) { t25 = i; break; } }
  return ((t25 - t5) / SR) * 3;
}
const plain = { predelay: 0, damp: 0, mod: 0, shimmer: 0 };

describe('reverb', () => {
  it('line lengths are pairwise coprime and 20 to 60 ms at size 1', () => {
    for (let i = 0; i < FDN_LENGTHS.length; i++) {
      expect(FDN_LENGTHS[i]! / 48).toBeGreaterThan(20);
      expect(FDN_LENGTHS[i]! / 48).toBeLessThan(60);
      for (let j = i + 1; j < FDN_LENGTHS.length; j++) expect(gcd(FDN_LENGTHS[i]!, FDN_LENGTHS[j]!)).toBe(1);
    }
  });

  it('the decay time matches the RT60 setting within 25%', () => {
    for (const decay of [0.8, 2, 5]) {
      const ir = run(make(REVERB, { ...plain, decay }), impulse(Math.ceil(SR * decay * 0.8))).l;
      const t = rt60(ir);
      expect(t).toBeGreaterThan(decay * 0.75);
      expect(t).toBeLessThan(decay * 1.25);
    }
  }, 60000);

  it('size scales the decay with it held to the RT60 (bigger room, same time)', () => {
    const ir = run(make(REVERB, { ...plain, decay: 2, size: 1.8 }), impulse(SR * 2)).l;
    const t = rt60(ir);
    expect(t).toBeGreaterThan(1.5); expect(t).toBeLessThan(2.5);
  });

  it('pre-delay holds the reverb back', () => {
    const out = run(make(REVERB, { ...plain, predelay: 100 }), impulse(SR / 2)).l;
    let first = 0; while (first < out.length && Math.abs(out[first]!) < 1e-6) first++;
    expect(first).toBeGreaterThanOrEqual(4800);
  });

  it('damping darkens the tail', () => {
    const hfShare = (damp: number) => {
      const y = run(make(REVERB, { ...plain, damp, decay: 3 }), impulse(SR * 2)).l.subarray(SR / 2, SR * 3 / 2);
      const hp = new OnePole(SR, 4000); const h = y.map((v) => hp.hp(v));
      return (rms(h) / rms(y)) ** 2;
    };
    const bright = hfShare(0), dark = hfShare(0.8);
    expect(dark).toBeLessThan(bright * 0.3);
  });

  it('width 0 is mono, width 1 is decorrelated', () => {
    const x = noise(SR, 0.5, 2);
    const mono = run(make(REVERB, { width: 0 }), x);
    for (let i = 0; i < SR; i += 97) expect(mono.l[i]).toBeCloseTo(mono.r[i]!, 6);
    const wide = run(make(REVERB, { width: 1 }), x);
    let ab = 0, aa = 0, bb = 0; for (let i = SR / 2; i < SR; i++) { ab += wide.l[i]! * wide.r[i]!; aa += wide.l[i]! ** 2; bb += wide.r[i]! ** 2; }
    expect(Math.abs(ab / Math.sqrt(aa * bb))).toBeLessThan(0.5);
  });

  it('shimmer adds energy an octave up', () => {
    const x = sine(SR / 2, 440, 0.5); const pad = new Float32Array(SR * 2); pad.set(x);
    const ratio = (shimmer: number) => {
      const y = run(make(REVERB, { ...plain, decay: 4, shimmer }), pad).l.subarray(SR, SR * 2);
      return tone(y, 880) / tone(y, 440);
    };
    const off = ratio(0), on = ratio(0.8);
    expect(off).toBeLessThan(0.05);
    expect(on).toBeGreaterThan(off * 20);
  });

  it('shimmer -12 adds energy an octave down', () => {
    const x = sine(SR / 2, 880, 0.5); const pad = new Float32Array(SR * 2); pad.set(x);
    const y = run(make(REVERB, { ...plain, decay: 4, shimmer: 0.8, pitch: 3 }), pad).l.subarray(SR, SR * 2);
    const off = run(make(REVERB, { ...plain, decay: 4, shimmer: 0 }), pad).l.subarray(SR, SR * 2);
    expect(tone(y, 440) / tone(y, 880)).toBeGreaterThan(20 * (tone(off, 440) / tone(off, 880)));
  });

  it('freeze holds the level and mutes the input', () => {
    const d = make(REVERB, { ...plain, decay: 1 });
    run(d, noise(SR, 0.5, 9), noise(SR, 0.5, 10));
    d.setParam('freeze', 1);
    // Keep feeding loud noise: frozen, it must not get in.
    const out = run(d, noise(SR * 6, 0.9, 11), noise(SR * 6, 0.9, 12)).l;
    const early = rms(out.subarray(SR, SR * 2)), late = rms(out.subarray(SR * 5, SR * 6));
    expect(early).toBeGreaterThan(0.01);
    expect(late / early).toBeGreaterThan(0.8);
    expect(late / early).toBeLessThan(1.25);
    // Unfrozen, the same 1 s decay would be 60 dB down by now.
    d.setParam('freeze', 0);
    const after = run(d, new Float32Array(SR * 4)).l;
    expect(rms(after.subarray(SR * 3))).toBeLessThan(early * 0.01);
  });

  it('freeze with shimmer at max stays bounded for 10 s', () => {
    const d = make(REVERB, maxed(REVERB, { freeze: 0 }));
    run(d, noise(SR * 2, 0.9, 3), noise(SR * 2, 0.9, 4));
    d.setParam('freeze', 1);
    const out = run(d, new Float32Array(SR * 10));
    expect(finite(out.l) && finite(out.r)).toBe(true);
    expect(Math.max(peak(out.l), peak(out.r))).toBeLessThan(8);
    expect(rms(out.l.subarray(SR * 9))).toBeGreaterThan(0.01); // and it is still holding
  }, 60000);

  it('every shimmer pitch at full shimmer still dies away once the input stops', () => {
    for (const pitch of [0, 1, 2, 3]) {
      const d = make(REVERB, { shimmer: 1, pitch, decay: 3 });
      run(d, noise(SR / 2, 0.9, 5));
      const out = run(d, new Float32Array(SR * 6)).l;
      const first = rms(out.subarray(0, SR)), last = rms(out.subarray(SR * 5));
      expect(last).toBeLessThan(first * 1e-3);
    }
  }, 60000);

  it('stepping params mid-sine does not zip', () => {
    const steps: [string, number][] = [['size', 1.6], ['decay', 8], ['damp', 1], ['predelay', 60], ['diffusion', 0.2], ['mod', 1], ['width', 0], ['pitch', 2], ['freeze', 1]];
    for (const [id, v] of steps) {
      const d = make(REVERB);
      const out = run(d, sine(SR * 2, 220, 0.5), undefined, (b) => { if (b === 450) d.setParam(id, v); });
      for (const ch of [out.l, out.r]) {
        const tail = ch.subarray(SR);
        expect(maxSecondDiff(tail)).toBeLessThan(0.01 * peak(tail)); // 1% of the output amplitude
      }
    }
  }, 60000);

  it('turning shimmer up mid-sine is no harsher than shimmer that was on all along', () => {
    // Shimmer stacks octaves of the sine (up to several kHz), so its second difference is large by nature; the turn
    // itself must add nothing on top of the steady state.
    const steady = run(make(REVERB, { shimmer: 0.7 }), sine(SR * 2, 220, 0.5)).l.subarray(SR);
    const d = make(REVERB);
    const turned = run(d, sine(SR * 2, 220, 0.5), undefined, (b) => { if (b === 450) d.setParam('shimmer', 0.7); }).l.subarray(SR);
    expect(maxSecondDiff(turned) / peak(turned)).toBeLessThan(1.5 * maxSecondDiff(steady) / peak(steady));
  });

  it('reset clears the tail', () => {
    const d = make(REVERB);
    run(d, noise(SR, 0.5));
    d.reset();
    expect(peak(run(d, new Float32Array(SR / 4)).l)).toBe(0);
  });

  it('reports CPU', () => {
    const def = cpuPercent(REVERB), max = cpuPercent(REVERB, maxed(REVERB, { freeze: 0 }));
    console.log(`CPU reverb: ${def.toFixed(2)}% default, ${max.toFixed(2)}% max (shimmer on, freeze off)`);
    expect(Number.isFinite(max)).toBe(true); // wall-clock figure: printed for the README, not asserted (noisy on a busy machine)
  });
});
