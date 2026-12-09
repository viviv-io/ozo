import { expect, test } from 'bun:test';
import { assignRolePatch, defaultSound, engineGain, fmMix, handoffRolesPatch, likesFor, mergeSound, readLike, readSound, rolePadEngine, FX_MAX_SLOTS } from './sound';

test('defaults: fewer instruments, the arps off', () => {
  const s = defaultSound();
  expect(s.layers.arps.on).toBe(false);
  expect(fmMix(s).arps).toBe(0);
  expect(fmMix(s).bass).toBe(1);
  expect(s.murum.on).toBe(false);
});

test('bad JSON falls back to the defaults, values are clamped', () => {
  expect(readSound(null)).toEqual(defaultSound());
  const s = readSound({ layers: { lead: { on: 'x', level: 9 } }, murum: { level: -3, layers: { fire: 2 } }, leadBlocked: ['a', 'a', 3] });
  expect(s.layers.lead).toEqual({ on: true, level: 2 });
  expect(s.murum.level).toBe(0);
  expect(s.murum.layers.fire).toBe(1);
  expect(s.leadBlocked).toEqual(['a']);
});

test('the mixer: a strip per engine, vovov included; a patch touches one strip', () => {
  const s = mergeSound(defaultSound(), { engines: { vovov: { level: 0.4 }, pipip: { on: false } }, vovov: { style: 'chant' } });
  expect(Object.keys(s.engines)).toContain('vovov');
  expect(Object.keys(s.engines)).toContain('murum');
  expect(s.engines.vovov).toEqual({ on: true, level: 0.4 });
  expect(engineGain(s, 'pipip')).toBe(0);
  expect(engineGain(s, 'tumut')).toBe(1);
  expect(s.vovov).toEqual({ amount: 0.5, style: 'chant' });
});

test('a patch changes only what it names', () => {
  const s = mergeSound(defaultSound(), { layers: { arps: { on: true } }, murum: { on: true, layers: { birds: 0.1 } } });
  expect(s.layers.arps).toEqual({ on: true, level: 0.6 });
  expect(s.layers.lead.level).toBe(0.8);
  expect(s.murum.on).toBe(true);
  expect(s.murum.layers.birds).toBe(0.1);
  expect(s.murum.layers.water).toBe(0.6);
});

test('likes: kept with their context, found per station', () => {
  const a = readLike({ id: 'a', at: '2026-12-08T01:00:00Z', sound: { engines: { pipip: { on: false } } }, context: { station: 'garage-nights', genre: 'uk-garage-2-step', engine: 'fm' } })!;
  const b = readLike({ id: 'b', at: '2026-12-08T02:00:00Z', sound: {}, context: { station: 'warp-field', engine: 'nope' } })!;
  expect(a.sound.engines.pipip.on).toBe(false);
  expect(b.context.engine).toBeNull();
  expect(readLike({ id: 3 })).toBeNull();
  expect(likesFor([a, b], { station: 'garage-nights' }).map((l) => l.id)).toEqual(['a']);
  expect(likesFor([a, b], {}).map((l) => l.id)).toEqual(['b', 'a']);
});

test('automation: on by default, each move switchable', () => {
  const s = mergeSound(defaultSound(), { automation: { amount: 0.8, moves: { wobble: false } } });
  expect(s.automation.on).toBe(true);
  expect(s.automation.amount).toBe(0.8);
  expect(s.automation.moves.wobble).toBe(false);
  expect(s.automation.moves.filterBuild).toBe(true);
});

test('eq: flat master by default; a strip EQ is set whole and removed with null', () => {
  const d = defaultSound();
  expect(d.eq.master.bands).toEqual([]);
  const band = { type: 'bell', freq: 300, gain: -3, q: 1 };
  const s = mergeSound(d, { eq: { strips: { pipip: { version: 1, bands: [band] } } } });
  expect(s.eq.strips.pipip?.bands.length).toBe(1);
  expect(s.eq.master.bands).toEqual([]);
  expect(mergeSound(s, { eq: { strips: { pipip: null } } }).eq.strips.pipip).toBeUndefined();
});

test('effects per strip: read defensively, capped, merged whole per strip, null removes', () => {
  const rack = { version: 1, slots: [{ id: 's1', type: 'delay', on: true, mix: 0.4, params: { time: 0.3 } }] };
  const s = readSound({ fx: { tumut: rack, wubuw: 'junk', nope: rack, pipip: { version: 1, slots: [] } } });
  expect(Object.keys(s.fx)).toEqual(['tumut']);
  expect(s.fx.tumut!.slots[0]).toEqual({ id: 's1', type: 'delay', on: true, mix: 0.4, params: { time: 0.3 } });
  const many = readSound({ fx: { tumut: { version: 1, slots: Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, type: 'chorus' })) } } });
  expect(many.fx.tumut!.slots.length).toBe(FX_MAX_SLOTS);
  let m = mergeSound(s, { fx: { wubuw: rack } });
  expect(Object.keys(m.fx).sort()).toEqual(['tumut', 'wubuw']);
  m = mergeSound(m, { fx: { tumut: null } });
  expect(Object.keys(m.fx)).toEqual(['wubuw']);
});

test('MIDI role slots: defaults, defensive read, assign patch', () => {
  const d = defaultSound();
  expect(d.roles.lead).toBe('ziriz');
  expect(d.roles.drums).toBe('tumut');
  expect(rolePadEngine(d)).toBe('humuh');
  expect(readSound({ roles: { lead: 'wawaw', drums: 'nope' } }).roles).toMatchObject({ lead: 'wawaw', drums: 'tumut' });
  const p = assignRolePatch('lead', 'humuh');
  expect(p).toMatchObject({ roles: { lead: 'humuh' }, engines: { humuh: { on: true } }, lead: 'humuh-hollow' });
  expect(mergeSound(d, p).roles.lead).toBe('humuh');
  const chords = mergeSound(d, assignRolePatch('chords', 'tabat'));
  expect(chords.roles.chords).toBe('tabat');
  expect(rolePadEngine(chords)).toBe('tabat');
  expect(rolePadEngine(mergeSound(d, assignRolePatch('chords', 'ziriz')))).toBeNull();
});

test('handoffRolesPatch: swap every role between two strips (live reassign)', () => {
  const d = defaultSound();
  // pipip owns arps + chip; vovov owns vocals — swap so each takes the other's jobs
  const p = handoffRolesPatch(d, 'pipip', 'vovov');
  expect(p).toMatchObject({
    roles: { arps: 'vovov', chip: 'vovov', vocals: 'pipip' },
    engines: { pipip: { on: true }, vovov: { on: true } },
  });
  const next = mergeSound(d, p);
  expect(next.roles.arps).toBe('vovov');
  expect(next.roles.chip).toBe('vovov');
  expect(next.roles.vocals).toBe('pipip');
  expect(next.engines.vovov.on).toBe(true);
  // Same strip → empty patch
  expect(handoffRolesPatch(d, 'pipip', 'pipip')).toEqual({});
});

test('handoffRolesPatch: empty from still claims default jobs (not focus-only)', () => {
  const d = mergeSound(defaultSound(), { roles: { arps: 'ziriz', chip: 'ziriz' } });
  // pipip owns nothing now; defaults still say arps+chip belong to pipip — claim them onto vovov
  const p = handoffRolesPatch(d, 'pipip', 'vovov');
  expect(p).toMatchObject({
    roles: { arps: 'vovov', chip: 'vovov' },
    engines: { pipip: { on: true }, vovov: { on: true } },
  });
});
