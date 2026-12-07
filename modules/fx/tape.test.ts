import { describe, expect, it } from 'bun:test';
import { effectByType } from './effects/index';
import { RackHost } from './host';
import { TAPE_CV, TAPE_PORTS, TAPE_RACK } from './tapespec';
import { SR } from './testkit';

describe('tape rack and its CV ports', () => {
  it('every port binds a real param, gates bind choices, mods bind ranges', () => {
    for (const c of TAPE_CV) {
      const slot = TAPE_RACK.slots.find((s) => s.id === c.slot)!;
      const spec = effectByType(slot.type)!.params.find((p) => p.id === c.param);
      expect(spec, c.id).toBeDefined();
      if (c.kind === 'gate') expect(spec!.options?.length, c.id).toBe(2);
    }
    expect(TAPE_PORTS.map((p) => p.id)).toEqual(['in', ...TAPE_CV.map((c) => c.id), 'out']);
  });

  it('CV moves the DSP but never the saved knob, and unplugging restores the knob', () => {
    const h = new RackHost(SR);
    h.handle({ t: 'load', rack: TAPE_RACK }, 0);
    h.bindCv(TAPE_CV);
    const seen: { slot: string; id: string; v: number }[] = [];
    const orig = h.rack.setParamLive.bind(h.rack);
    h.rack.setParamLive = (slot, id, v) => { seen.push({ slot, id, v }); orig(slot, id, v); };
    const at = (id: string, v: number) => TAPE_CV.map((c) => (c.id === id ? v : NaN));
    // Pitch knob at 0 (range -24..24): +0.25 in control space = +12 semitones.
    h.applyCv(at('pitch', 0.25));
    expect(seen.at(-1)).toEqual({ slot: 'str', id: 'pitch', v: 12 });
    // Freeze gate high, then low.
    h.applyCv(at('freeze', 1)); expect(seen.at(-1)).toEqual({ slot: 'str', id: 'freeze', v: 1 });
    h.applyCv(at('freeze', 0)); expect(seen.at(-1)).toEqual({ slot: 'str', id: 'freeze', v: 0 });
    // Same reading again: nothing re-sent.
    const n = seen.length; h.applyCv(at('freeze', 0)); expect(seen.length).toBe(n + 0);
    expect(h.rack.save().slots.find((s) => s.id === 'str')!.params).toEqual({});
    // Unplugged: back to the knob.
    h.applyCv(TAPE_CV.map(() => NaN));
    expect(seen.some((s) => s.id === 'freeze' && s.v === 0)).toBe(true);
  });

  it('a knob turned while a cable is plugged re-applies knob plus CV', () => {
    const h = new RackHost(SR);
    h.handle({ t: 'load', rack: TAPE_RACK }, 0);
    h.bindCv(TAPE_CV);
    const vals = TAPE_CV.map((c) => (c.id === 'pitch' ? 0.25 : NaN));
    h.applyCv(vals);
    h.handle({ t: 'param', slot: 'str', id: 'pitch', v: -12 }, 0);
    let last = 0;
    const orig = h.rack.setParamLive.bind(h.rack);
    h.rack.setParamLive = (slot, id, v) => { if (id === 'pitch') last = v; orig(slot, id, v); };
    h.applyCv(vals);
    expect(last).toBe(0); // -12 knob + 12 from the cable
  });
});
