import { describe, expect, test } from 'bun:test';
import { FakeContext } from './test/fakeAudio';
import { FlowSource } from './engine';
import { GENRES } from './genres';
import { MOODS } from './moods';
import { laneAllowed, readParts } from './parts';

const g = globalThis as unknown as { window?: unknown };
g.window ??= globalThis;

describe('the stream cockpit\'s part switches', () => {
  test('readParts: missing is on, false is off', () => {
    expect(readParts({ rim: false })).toEqual({ pluck: true, rim: false, chime: true, stab: true });
    expect(readParts(null)).toEqual({ pluck: true, rim: true, chime: true, stab: true });
    expect(laneAllowed(readParts({ rim: false }), 'rim')).toBe(false);
    expect(laneAllowed(readParts({ rim: false }), 'kick')).toBe(true);
  });

  /** Runs 40 s of every anchor's music and counts what each part played. */
  async function run(parts?: Parameters<FlowSource['setParts']>[0]) {
    const ctx = new FakeContext();
    const lanes: string[] = [];
    const src = new FlowSource([...MOODS, ...GENRES], MOODS[0], {
      context: () => ctx as unknown as AudioContext, timers: false,
      voices: { trigger: (lane: string) => { lanes.push(lane); return true; } } as never,
    });
    const n = { pluck: 0, stab: 0, chime: 0 };
    const s = src as unknown as Record<string, unknown>;
    s.pluck = () => { n.pluck++; }; s.stab = () => { n.stab++; }; s.chime = () => { n.chime++; };
    if (parts) src.setParts(parts);
    await src.play();
    for (const [e, sc] of [[0.8, 0], [0.4, 0.9], [0.9, 0.3]] as const) {
      src.setPoint(e, 0.5, 0); src.setSoundscape(sc);
      for (let i = 0; i < 400; i++) { ctx.currentTime += 0.2; src.pumpNow(); }
    }
    src.dispose();
    return { ...n, rim: lanes.filter((l) => l === 'rim').length, kick: lanes.filter((l) => l === 'kick').length };
  }

  test('off parts play nothing; the drums go on', async () => {
    const off = await run({ pluck: false, rim: false, chime: false, stab: false });
    expect(off.pluck).toBe(0);
    expect(off.stab).toBe(0);
    expect(off.chime).toBe(0);
    expect(off.rim).toBe(0);
    expect(off.kick).toBeGreaterThan(0);
    const on = await run();
    expect(on.pluck + on.stab + on.rim).toBeGreaterThan(0);
  });
});
