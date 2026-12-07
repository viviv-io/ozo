import { describe, expect, it } from 'bun:test';
import { MOODS, planTransition } from '../model';
import { driveNobon, type NobonLike } from './fx';

type Call = { id: string; from: number; to: number; start: number; end: number; shape?: string };
const fake = () => {
  const calls: Call[] = [];
  const node: NobonLike = {
    macro: () => { throw new Error('use ramp'); },
    ramp: (id, from, to, start, end, shape) => { calls.push({ id, from, to, start, end, shape }); },
  };
  return { node, calls };
};

describe('modom -> nobon adapter', () => {
  it('the transition knob becomes the plan transition id, on the beat grid', () => {
    const { node, calls } = fake();
    driveNobon(planTransition(MOODS.dark!.targets, { transition: 'riser', toMood: 'bright', atBeat: 3 }), node);
    expect(calls[0]).toEqual({ id: 'riser', from: 0, to: 1, start: 4, end: 36, shape: 'exp' });
    expect(calls[1]).toMatchObject({ id: 'riser', from: 0, to: 0, start: 36 });   // snap release
  });
  it('sends only the macros nobon maps', () => {
    const { node, calls } = fake();
    driveNobon(planTransition(MOODS.dreamy!.targets, { toMood: 'gritty', atBeat: 0 }), node);
    const ids = new Set(calls.map((c) => c.id));
    expect([...ids].every((i) => ['brightness', 'space', 'grit', 'width'].includes(i))).toBe(true);
    expect(ids.has('grit')).toBe(true);
  });
});
