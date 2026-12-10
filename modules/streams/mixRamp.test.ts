import { describe, expect, test } from 'bun:test';
import { MIX_RAMP, MIX_RAMP_MUTE, rampGain } from './mixRamp';

describe('rampGain', () => {
  test('calls setTargetAtTime with clamped value and MixGraph defaults', () => {
    const calls: [number, number, number][] = [];
    const param = {
      setTargetAtTime: (v: number, t: number, k: number) => {
        calls.push([v, t, k]);
        return param as unknown as AudioParam;
      },
    };
    rampGain(param, 1.5, 12);
    rampGain(param, -0.2, 13, MIX_RAMP_MUTE);
    expect(calls).toEqual([
      [1, 12, MIX_RAMP],
      [0, 13, MIX_RAMP_MUTE],
    ]);
  });
  test('tolerates null', () => {
    expect(() => rampGain(null, 1, 0)).not.toThrow();
  });
});
