import { describe, expect, it } from 'bun:test';
import { popCommands, pops } from './registry';

describe('pop registry', () => {
  it('gives each pop an Open command for fetef', () => {
    const opened: string[] = [];
    const cmds = popCommands([{ id: 'dilid', title: 'dilid', line: 'Stretch', load: async () => ({ Body: () => null }) }], (id) => opened.push(id));
    const c = cmds.find((x) => x.id === 'pop.dilid')!;
    expect(c.label).toBe('Open the dilid pop');
    expect(c.scope).toBe('global');
    expect(c.keywords).toContain('pop');
    c.run!();
    expect(opened).toEqual(['dilid']);
  });

  it('register replaces on a hot update and the remover only removes its own', () => {
    const v = pops.version();
    const load = async () => ({ Body: () => null });
    const off1 = pops.register({ id: 'test-pop', title: 'Test', line: 'x', load });
    const off2 = pops.register({ id: 'test-pop', title: 'Test 2', line: 'y', load });
    expect(pops.get('test-pop')!.title).toBe('Test 2');
    off1();
    expect(pops.get('test-pop')).toBeDefined();
    off2();
    expect(pops.get('test-pop')).toBeUndefined();
    expect(pops.version()).toBeGreaterThan(v);
  });
});
