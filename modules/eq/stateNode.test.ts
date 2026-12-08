import { describe, expect, test } from 'bun:test';
import { EMPTY_STATE, makeBand, type BelebState } from './design';
import { createStateNode } from './stateNode';

describe('a beleb with no sound (the stream cockpit)', () => {
  test('every editor call reports the whole state', () => {
    const seen: BelebState[] = [];
    const n = createStateNode(undefined, (s) => seen.push(s));
    n.setBand(makeBand(0, 'bell', 200, -3));
    n.setBand(makeBand(1, 'highShelf', 8000, 2));
    n.setBand({ ...makeBand(0, 'bell', 250, -4) });
    n.removeBand(1);
    n.setMode('analog');
    n.setAutoGain(true);
    n.setOutDb(-1.5);
    const last = seen.at(-1)!;
    expect(seen).toHaveLength(7);
    expect(last.bands.map((b) => [b.id, b.freq, b.gain])).toEqual([[0, 250, -4]]);
    expect([last.mode, last.autoGain, last.outDb]).toEqual(['analog', true, -1.5]);
    expect(n.save()).toEqual(last);
  });
  test('reports are copies; load replaces', () => {
    const seen: BelebState[] = [];
    const n = createStateNode({ ...EMPTY_STATE, bands: [makeBand(3)] }, (s) => seen.push(s));
    n.setOutDb(2);
    seen[0]!.bands.length = 0;
    expect(n.save().bands).toHaveLength(1);
    n.load({ ...EMPTY_STATE, bands: [] });
    expect(n.save().bands).toEqual([]);
    expect(n.latency).toBe(0);
  });
});
