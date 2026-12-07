import { describe, expect, it } from 'bun:test';
import { EFFECTS } from '../fx/effects/index';
import { fit } from '../synths/engine/types';
import { popCommands, pops } from '../pops/registry';
import { FX_POPS, REPLACED, SKIPPED, fxPopId, fxPorts, fxTitle, modTargets, soloRack } from './catalog';
import './register';

describe('effect pops', () => {
  it('there is one pop per kerek effect, except the ones with their own pop', () => {
    expect(FX_POPS.length).toBe(EFFECTS.length - Object.keys(SKIPPED).length);
    expect(FX_POPS.length).toBeGreaterThanOrEqual(25);
    expect(new Set(FX_POPS.map((s) => s.id)).size).toBe(FX_POPS.length);
    for (const s of FX_POPS) expect(s.id).toBe(fxPopId(s.type));
    expect(FX_POPS.some((s) => s.type === 'stretch')).toBe(false);
  });

  it('every pop is registered and opens from fetef as "Open the <name> pop"', () => {
    const cmds = popCommands(pops.all());
    for (const s of FX_POPS.filter((x) => !REPLACED[x.type])) {
      expect(pops.get(s.id)?.title).toBe(s.title);
      expect(cmds.find((c) => c.id === `pop.${s.id}`)?.label).toBe(`Open the ${s.title} pop`);
    }
  });

  it('public names come from NAMES.md where an effect has its own', () => {
    const t = (type: string) => fxTitle(EFFECTS.find((e) => e.type === type)!);
    expect(t('crush')).toBe('kuruk · Crush');
    expect(t('bbd')).toBe('wobow · Bucket delay');
    expect(t('looper')).toBe('yoyoy · Tape looper');
    expect(t('beleb')).toBe('beleb dynamic EQ');
    expect(t('filter')).toBe('Filter');
    expect(t('analogfilter')).toBe('rezer · Analog filters');
  });

  it('every param lands in exactly one group, and presets only use real params in range', () => {
    for (const s of FX_POPS) {
      expect(s.groups.flatMap((g) => g.params).length).toBe(s.def.params.length);
      for (const p of s.presets) for (const [id, v] of Object.entries(p.values)) {
        const spec = s.def.params.find((q) => q.id === id)!;
        expect(spec).toBeDefined();
        expect(fit(spec, v)).toBe(v);
      }
    }
    expect(FX_POPS.filter((s) => s.presets.length).map((s) => s.type).sort()).toEqual(['analogfilter', 'bbd', 'distort', 'drivefilter', 'looper', 'retro']);
  });

  it('each is a Playground node: in, out and a mod input per continuous param', () => {
    for (const s of FX_POPS) {
      const ports = fxPorts(s.type);
      expect(ports[0]!.id).toBe('in'); expect(ports.at(-1)!.id).toBe('out');
      const mods = ports.filter((p) => p.signal === 'mod');
      expect(mods.length).toBe(modTargets(s.def).length);
      for (const m of mods) { const spec = s.def.params.find((p) => p.id === m.param)!; expect(spec.options).toBeUndefined(); }
    }
  });

  it('a solo rack holds just the effect', () => {
    const r = soloRack('delay', { feedback: 0.4 }, false, 0.3);
    expect(r).toEqual({ version: 1, slots: [{ id: 's1', type: 'delay', on: false, mix: 0.3, params: { feedback: 0.4 } }] });
  });

  it('rezer replaces the Filter and Drive filter pops in the list; their old ids open it', () => {
    const ids = pops.all().map((p) => p.id);
    expect(ids).toContain('fx-analogfilter');
    expect(ids).not.toContain('fx-filter');
    expect(ids).not.toContain('fx-drivefilter');
    expect(pops.resolve('fx-filter')).toBe('fx-analogfilter');
    expect(pops.resolve('fx-drivefilter')).toBe('fx-analogfilter');
    expect(pops.get('fx-filter')?.title).toBe('rezer · Analog filters');
    expect(popCommands(pops.all()).some((c) => c.id === 'pop.fx-filter')).toBe(false);
    // Their stores and Playground nodes stay (saved patches keep working).
    expect(fxPorts('filter').length).toBeGreaterThan(2);
    expect(fxPorts('drivefilter').length).toBeGreaterThan(2);
  });
});
