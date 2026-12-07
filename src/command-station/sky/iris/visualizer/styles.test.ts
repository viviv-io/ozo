import { describe, expect, test } from 'bun:test';
import {
  torusOuter,
  mirrorAngle,
  torusHole,
  torusLight,
  torusRadius,
  torusRingRadius,
  torusTwist,
  tunnelRadius,
} from './styles';

const TAU = 2 * Math.PI;

describe('mirrorAngle', () => {
  test('weight 0 returns the input exactly', () => {
    for (const angle of [0, 0.4, -0.4, 1.7, -2.9, Math.PI, TAU * 3, -TAU * 5]) {
      expect(mirrorAngle(angle, 6, 0)).toBe(angle);
      expect(mirrorAngle(angle, 1, 0)).toBe(angle);
      expect(mirrorAngle(angle, 12, 0)).toBe(angle);
    }
  });

  test('weight 1 folds into the first half wedge', () => {
    for (const segments of [1, 2, 3, 6, 12]) {
      const wedge = TAU / segments;
      for (let i = 0; i < 40; i += 1) {
        const angle = -TAU * 2 + (i / 39) * TAU * 4;
        const folded = mirrorAngle(angle, segments, 1);
        expect(folded).toBeGreaterThanOrEqual(0);
        expect(folded).toBeLessThanOrEqual(wedge / 2 + 1e-12);
      }
    }
  });

  test('symmetric angles fold to the same value at weight 1', () => {
    for (const segments of [2, 3, 6, 12]) {
      for (const angle of [0.13, 0.6, 1.1, 2.4]) {
        expect(mirrorAngle(angle, segments, 1)).toBeCloseTo(
          mirrorAngle(-angle, segments, 1),
          12,
        );
      }
    }
  });

  test('stays finite for segments 1..12', () => {
    for (let segments = 1; segments <= 12; segments += 1) {
      for (const angle of [0, 0.5, -0.5, 3, -7, TAU * 4]) {
        for (const weight of [0, 0.25, 0.5, 0.75, 1]) {
          expect(Number.isFinite(mirrorAngle(angle, segments, weight))).toBe(true);
        }
      }
    }
  });

  test('clamps weights outside 0..1', () => {
    expect(mirrorAngle(0.7, 6, -2)).toBe(0.7);
    expect(mirrorAngle(0.7, 6, 4)).toBe(mirrorAngle(0.7, 6, 1));
  });
});

describe('tunnelRadius', () => {
  test('weight 0 returns the input exactly', () => {
    for (const radius of [0, 0.05, 0.3, 0.7, 1, 1.5]) {
      for (const time of [0, 0.9, 3.3, 12, -4]) {
        expect(tunnelRadius(radius, time, 0)).toBe(radius);
      }
    }
  });

  test('weight 1 pulls a radius inward', () => {
    for (const time of [0, 0.9, 1.7, 3.3, 7.5, 12]) {
      expect(tunnelRadius(0.3, time, 1)).toBeLessThan(0.3);
    }
  });

  test('never returns a negative radius', () => {
    for (let i = 0; i <= 150; i += 1) {
      const radius = i / 100;
      for (const time of [0, 2.5, 9]) {
        for (const weight of [0, 0.5, 1, 4]) {
          expect(tunnelRadius(radius, time, weight)).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  test('stays finite for radius 0..1.5', () => {
    for (let i = 0; i <= 150; i += 1) {
      const radius = i / 100;
      for (const time of [0, 1, 5, 30]) {
        for (const weight of [0, 0.3, 0.7, 1]) {
          expect(Number.isFinite(tunnelRadius(radius, time, weight))).toBe(true);
        }
      }
    }
  });

  test('clamps weights outside 0..1', () => {
    expect(tunnelRadius(0.5, 2, -3)).toBe(tunnelRadius(0.5, 2, 0));
    expect(tunnelRadius(0.5, 2, 9)).toBe(tunnelRadius(0.5, 2, 1));
  });
});

describe('torusRadius', () => {
  test('weight 0 returns the input exactly', () => {
    for (const radius of [0, 0.05, 0.2, 0.27, 0.5, 1, 1.5]) {
      for (const time of [0, 0.7, 3.3, 12, -4]) {
        expect(torusRadius(radius, time, 0)).toBe(radius);
      }
    }
  });

  test('clamps weights outside 0..1', () => {
    expect(torusRadius(0.2, 1, -2)).toBe(torusRadius(0.2, 1, 0));
    expect(torusRadius(0.2, 1, 5)).toBe(torusRadius(0.2, 1, 1));
  });

  test('weight 1 pulls radius outward (samples further out)', () => {
    for (const time of [0, 0.9, 1.7, 3.3, 7.5, 12]) {
      expect(torusRadius(0.2, time, 1)).toBeGreaterThan(0.2);
    }
  });

  test('pull is strongest near ring radius', () => {
    for (const time of [0, 0.8, 2.2, 5]) {
      const R = torusRingRadius(time);
      const near = torusRadius(R, time, 1) - R;
      const far = torusRadius(0.8, time, 1) - 0.8;
      expect(near).toBeGreaterThan(far);
    }
  });

  test('never negative and finite for radius 0..1.5', () => {
    for (let i = 0; i <= 150; i += 1) {
      const radius = i / 100;
      for (const time of [0, 2.5, 9]) {
        for (const weight of [-1, 0, 0.5, 1, 4]) {
          const v = torusRadius(radius, time, weight);
          expect(Number.isFinite(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

describe('torusTwist', () => {
  test('weight 0 returns 0 exactly', () => {
    for (const radius of [0, 0.1, 0.3, 0.8, 1.5]) {
      expect(torusTwist(radius, 0)).toBe(0);
    }
  });

  test('clamps weights outside 0..1', () => {
    expect(torusTwist(0.2, -3)).toBe(0);
    expect(torusTwist(0.2, 4)).toBe(torusTwist(0.2, 1));
  });

  test('finite for radius 0..1.5', () => {
    for (let i = 0; i <= 150; i += 1) {
      const radius = i / 100;
      for (const weight of [0, 0.3, 1]) {
        expect(Number.isFinite(torusTwist(radius, weight))).toBe(true);
      }
    }
  });
});

describe('torusHole', () => {
  test('weight 0 returns 1 exactly', () => {
    for (const radius of [0, 0.05, 0.2, 0.5, 1.2]) {
      expect(torusHole(radius, 0)).toBe(1);
    }
  });

  test('clamps weights outside 0..1', () => {
    expect(torusHole(0.1, -1)).toBe(torusHole(0.1, 0));
    expect(torusHole(0.1, 3)).toBe(torusHole(0.1, 1));
  });

  test('minimal at radius 0 and rises with radius', () => {
    const atCenter = torusHole(0, 1);
    const atMid = torusHole(0.1, 1);
    const atFar = torusHole(0.5, 1);
    expect(atCenter).toBeLessThan(atMid);
    expect(atMid).toBeLessThan(atFar);
    expect(atCenter).toBeCloseTo(0.4, 12);
    expect(atFar).toBeGreaterThan(0.99);
  });

  test('finite and in 0..1 for radius 0..1.5', () => {
    for (let i = 0; i <= 150; i += 1) {
      const radius = i / 100;
      for (const weight of [-1, 0, 0.5, 1, 2]) {
        const v = torusHole(radius, weight);
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('torusLight', () => {
  test('values finite and in 0..1', () => {
    for (let i = 0; i <= 150; i += 1) {
      const radius = i / 100;
      for (const angle of [0, 0.5, 1.2, -2.3, Math.PI, TAU]) {
        for (const time of [0, 0.8, 3.3, 10]) {
          const { tube, plume } = torusLight(radius, angle, time);
          expect(Number.isFinite(tube)).toBe(true);
          expect(Number.isFinite(plume)).toBe(true);
          expect(tube).toBeGreaterThanOrEqual(0);
          expect(tube).toBeLessThanOrEqual(1);
          expect(plume).toBeGreaterThanOrEqual(0);
          expect(plume).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  test('plume is ~0 at radius 0 and beyond R+0.25', () => {
    for (const time of [0, 0.8, 2.2, 5]) {
      const R = torusRingRadius(time);
      for (const angle of [0, 0.7, 2.1, -1.5]) {
        expect(torusLight(0, angle, time).plume).toBeCloseTo(0, 6);
        expect(torusLight(R + 0.26, angle, time).plume).toBeCloseTo(0, 6);
        expect(torusLight(1.2, angle, time).plume).toBeCloseTo(0, 6);
      }
    }
  });
});

describe('torusOuter', () => {
  test('weight 0 is exactly 1', () => {
    for (const r of [0, 0.2, 0.5, 1]) expect(torusOuter(r, 3, 0)).toBe(1);
  });
  test('1 inside the ring, dimmer far outside, never below 0.15', () => {
    expect(torusOuter(0.1, 0, 1)).toBe(1);
    expect(torusOuter(0.8, 0, 1)).toBeCloseTo(0.15, 6);
    expect(torusOuter(0.4, 0, 1)).toBeLessThan(torusOuter(0.32, 0, 1));
  });
});
