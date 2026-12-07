// beleb inside kerek: the shared effect contract, and that a flat param set really is flat.
import { describe, expect, it } from 'bun:test';
import { effectContract, make, rms, run, sine, SR } from '../fx/testkit';
import { BELEB_EFFECT } from './kerek';

effectContract(BELEB_EFFECT);

describe('beleb in kerek', () => {
  it('is flat at defaults and a band boost lands', () => {
    const x = sine(SR / 2, 1000, 0.1);
    const flat = run(make(BELEB_EFFECT), x).l;
    expect(Math.abs(20 * Math.log10(rms(flat.subarray(SR / 4)) / rms(x.subarray(SR / 4))))).toBeLessThan(0.05);
    const up = run(make(BELEB_EFFECT, { 'b4.on': 1, 'b4.freq': 1000, 'b4.gain': 6 }), x).l;
    expect(Math.abs(20 * Math.log10(rms(up.subarray(SR / 4)) / rms(x.subarray(SR / 4))) - 6)).toBeLessThan(0.2);
  });
});
