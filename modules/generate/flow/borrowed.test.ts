import { describe, expect, test } from 'bun:test';
import { FakeContext } from './test/fakeAudio';
import { FlowSource } from './engine';
import { GENRES } from './genres';
import { MOODS } from './moods';

// The broadcast station lends Generate its own AudioContext and ends a Generate deck with stop() and dispose(): the
// station's context must stay running (closing or suspending it silenced the stream).
const g = globalThis as unknown as { window?: unknown };
g.window ??= globalThis;

describe('a borrowed AudioContext', () => {
  test('pause never suspends it and dispose never closes it; the engine stops its own sources', async () => {
    const ctx = new FakeContext();
    const src = new FlowSource([...MOODS, ...GENRES], MOODS[0], { context: () => ctx as unknown as AudioContext, timers: false });
    await src.play();
    for (let t = 0; t < 2; t += 0.02) { ctx.currentTime = t; src.pumpNow(); }
    const before = ctx.stopped;
    src.pause();
    await Bun.sleep(800); // pause's suspend timer is 700 ms
    expect(ctx.state).toBe('running');
    src.dispose();
    await Bun.sleep(10);
    expect(ctx.state).toBe('running');
    expect(ctx.onstatechange).toBeNull();
    expect(ctx.stopped).toBeGreaterThanOrEqual(before + 4); // the noise bed and the three bass oscillators
    expect(src.audioContext).toBeNull();
  });
  test('its own context is still closed on dispose', async () => {
    const ctx = new FakeContext();
    const src = new FlowSource([...MOODS, ...GENRES], MOODS[0], { context: () => ctx as unknown as AudioContext, timers: false });
    await src.play();
    (src as unknown as { ownsContext: boolean }).ownsContext = true; // as if it had made the context itself
    src.dispose();
    await Bun.sleep(10);
    expect(ctx.state).toBe('closed');
  });
});
