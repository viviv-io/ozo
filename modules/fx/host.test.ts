import { describe, expect, it } from 'bun:test';
import { type HostReply, RackHost } from './host';
import { stageMacros, stageRack } from './macro';
import { effectByType } from './effects/index';
import { BLOCK, SR, finite, sine } from './testkit';

describe('rack host (the worklet protocol)', () => {
  it('loads a rack, takes live changes and reports errors instead of throwing', () => {
    const replies: HostReply[] = [];
    const h = new RackHost(SR, (m) => replies.push(m));
    h.handle({ t: 'load', rack: { version: 1, slots: [{ id: 'w', type: 'width', on: true, mix: 1, params: {} }] } }, 0);
    h.handle({ t: 'param', slot: 'w', id: 'width', v: 0 }, 0);
    expect(h.rack.save().slots[0]!.params).toEqual({ width: 0 });
    h.handle({ t: 'macro', id: 'x', v: 1 }, 0);
    expect(replies.at(-1)).toEqual({ t: 'error', message: 'nobon: send macros first' });
  });

  it('keeps a beat clock from anchors, and launches commands on it', () => {
    const replies: HostReply[] = [];
    const h = new RackHost(SR, (m) => replies.push(m));
    h.handle({ t: 'load', rack: stageRack(effectByType) }, 0);
    h.handle({ t: 'macros', state: { version: 1, macros: stageMacros() } }, 0);
    h.handle({ t: 'clock', bpm: 120, beat: 10, frame: SR }, SR);
    expect(h.beatAt(SR * 2)).toBeCloseTo(12, 9);
    h.handle({ t: 'command', name: 'build' }, SR * 2); // beat 12 -> next 4-bar line is 16
    expect(replies.at(-1)).toEqual({ t: 'launched', transition: 'riser', start: 16, end: 48 });
    // Run audio through to beat 20 and check the riser is moving and values are reported.
    const l = sine(SR * 4, 330, 0.3), r = l.slice();
    for (let i = 0; i < l.length; i += BLOCK) h.process(l.subarray(i, i + BLOCK), r.subarray(i, i + BLOCK), BLOCK, SR * 2 + i);
    expect(finite(l)).toBe(true);
    const v = [...replies].reverse().find((m) => m.t === 'values');
    expect(v && v.t === 'values' && v.values.riser).toBeGreaterThan(0);
  });
});
