import { describe, expect, test } from 'bun:test';
import { createRegistry, memoryStorage, scopesOverlap, type CommandDef } from './registry';
import { RESERVED } from './reserved';
import { CLEAN_KEYS, DOCK_KEYS, HUD_KEYS, KEYBOARD_SCOPES, SHEET_KEYS, ozoCommands, scopesFor } from './ozo';

const press = (key: string, code: string, m: Partial<{ meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }> = {}, extra: object = {}) => {
  let prevented = false;
  return { e: { key, code, metaKey: !!m.meta, ctrlKey: !!m.ctrl, altKey: !!m.alt, shiftKey: !!m.shift, preventDefault: () => { prevented = true; }, ...extra }, prevented: () => prevented };
};
const noop = () => {};
const actions = { toggleHud: noop, collapseHud: noop, toggleSheet: noop, openSheet: noop, openPalette: noop, openShortcuts: noop, toggleDocks: noop, cleanView: noop, toggleCapture: noop, foldCapture: noop };

describe('registry', () => {
  test('scopes overlap when equal or one is global', () => {
    expect(scopesOverlap('global', 'tracker')).toBe(true);
    expect(scopesOverlap('page:/a', 'page:/a')).toBe(true);
    expect(scopesOverlap('page:/a', 'tracker')).toBe(false);
  });

  test('conflicts: a clash in one scope, a shadow across global, a reserved chord', () => {
    const r = createRegistry({ mac: true, reserved: RESERVED });
    r.register([
      { id: 'a', label: 'A', scope: 'page:/x', keys: ['Mod+j'] },
      { id: 'b', label: 'B', scope: 'page:/x', keys: ['cmd+J'] },
      { id: 'c', label: 'C', scope: 'global', keys: ['Mod+j'] },
      { id: 'd', label: 'D', scope: 'page:/y', keys: ['Mod+j'] },
      { id: 'e', label: 'E', scope: 'global', keys: ['Mod+w'] },
    ]);
    const k = r.conflicts().map((c) => `${c.a}-${c.b}:${c.kind}`).sort();
    expect(k).toEqual(['a-b:clash', 'a-c:shadow', 'b-c:shadow', 'c-d:shadow', 'e-reserved:reserved']);
    expect(r.check('Mod+j', 'page:/y', 'd').map((c) => c.b)).toEqual(['c']);
    expect(r.check('Shift', 'global')[0].kind).toBe('clash');
  });

  test('rebinding is saved per machine, reports conflicts, strict refuses clashes, reset restores', () => {
    const store = memoryStorage();
    const r = createRegistry({ mac: true, storage: store, reserved: RESERVED });
    r.register([{ id: 'hud', label: 'HUD', scope: 'global', keys: ['Mod+Shift+.'] }, { id: 'p', label: 'Palette', scope: 'global', keys: ['Mod+k'] }, { id: 'n', label: 'Notes', scope: 'engine', keys: ['a'], fixed: true }]);
    expect(r.rebind('hud', ['ctrl+shift+h'])).toEqual([]);
    expect(r.keysOf('hud')).toEqual(['Ctrl+Shift+h']);
    expect(store.load()).toEqual({ hud: ['Ctrl+Shift+h'] });
    expect(r.rebind('hud', ['Mod+k'], true)[0].b).toBe('p');
    expect(r.keysOf('hud')).toEqual(['Ctrl+Shift+h']);
    expect(r.rebind('hud', ['Shift+Escape'], true)[0].kind).toBe('reserved');
    expect(r.rebind('n', ['b'])[0].reason).toContain('fixed');
    r.rebind('hud', null);
    expect(r.keysOf('hud')).toEqual([]);
    // a new registry on the same storage keeps the binding (survives a reload)
    const again = createRegistry({ mac: true, storage: store });
    again.register({ id: 'hud', label: 'HUD', scope: 'global', keys: ['Mod+Shift+.'] });
    expect(again.keysOf('hud')).toEqual([]);
    again.reset('hud');
    expect(again.keysOf('hud')).toEqual(['Mod+Shift+.']);
  });

  test('dispatch: narrowest active scope wins, external commands step aside, typing and note pages are respected', () => {
    const ran: string[] = [];
    const r = createRegistry({ mac: true, keyboardScopes: ['tracker'] });
    const cmd = (id: string, scope: string, keys: string[], more: Partial<CommandDef> = {}): CommandDef => ({ id, label: id, scope, keys, run: () => ran.push(id), ...more });
    r.register([
      cmd('g', 'global', ['Mod+j']), cmd('p', 'page:/x', ['Mod+j']),
      cmd('help', 'global', ['Shift+/']), cmd('ext', 'global', ['Mod+k'], { external: true }),
      cmd('off', 'global', ['Mod+e'], { enabled: () => false }),
    ]);
    let k = press('j', 'KeyJ', { meta: true });
    expect(r.handle(k.e)).toBe(true); expect(ran).toEqual(['g']); expect(k.prevented()).toBe(true);
    r.setScopes(['page:/x']);
    r.handle(press('j', 'KeyJ', { meta: true }).e); expect(ran.at(-1)).toBe('p');
    k = press('k', 'KeyK', { meta: true });
    expect(r.handle(k.e)).toBe(false); expect(k.prevented()).toBe(false);
    expect(r.handle(press('e', 'KeyE', { meta: true }).e)).toBe(false);
    expect(r.handle(press('?', 'Slash', { shift: true }, { target: { tagName: 'INPUT' } }).e)).toBe(false);
    expect(r.handle(press('?', 'Slash', { shift: true }).e)).toBe(true);
    r.setScopes(['page:/pipip', 'tracker']);
    expect(r.handle(press('?', 'Slash', { shift: true }).e)).toBe(false);
    expect(r.handle(press('j', 'KeyJ', { meta: true }).e)).toBe(true);
    expect(r.handle(press('j', 'KeyJ', { meta: true }, { defaultPrevented: true }).e)).toBe(false);
    expect(r.handle(press('j', 'KeyJ', { meta: true }, { repeat: true }).e)).toBe(false);
  });

  test('search: label prefix first, then words, fuzzy, then description and keys; active scopes first', () => {
    const r = createRegistry({ mac: true });
    r.register([
      { id: 'hud', label: 'Performance HUD', description: 'cpu and dropouts', scope: 'global', keys: ['Mod+Shift+.'] },
      { id: 'sheet', label: 'Cheat sheet', scope: 'global' },
      { id: 'pat', label: 'Play pattern looped', scope: 'tracker', keys: ['Shift+Enter'] },
      { id: 'perf', label: 'Perform', scope: 'global' },
    ]);
    expect(r.search('perf').map((h) => h.cmd.id)).toEqual(['perf', 'hud']);
    expect(r.search('hud')[0].cmd.id).toBe('hud');
    expect(r.search('cpu')[0].cmd.id).toBe('hud');
    expect(r.search('chsh').map((h) => h.cmd.id)).toEqual(['sheet']);
    expect(r.search('p').at(-1)!.cmd.id).toBe('pat');
    expect(r.search('').length).toBe(4);
  });
});

describe('ozo commands', () => {
  const r = createRegistry({ mac: true, reserved: RESERVED, keyboardScopes: KEYBOARD_SCOPES });
  r.register(ozoCommands(actions));
  test('every id is unique and every chord parses', () => {
    const ids = ozoCommands(actions).map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of r.list()) expect(r.keysOf(c.id).length).toBe(c.keys?.length ?? 0);
  });
  test('the HUD and cheat-sheet keys clash with nothing and no browser or system chord', () => {
    for (const k of [...HUD_KEYS, ...SHEET_KEYS]) expect(r.check(k, 'global', 'hud.toggle').filter((c) => c.b !== 'sheet.toggle' && c.b !== 'hud.toggle').filter((c) => c.kind !== 'shadow' || !c.b.startsWith('create.'))).toEqual([]);
  });
  test('floating panels: H and Shift+H clash with nothing global; they step aside where bare keys play notes', () => {
    for (const k of [...DOCK_KEYS, ...CLEAN_KEYS]) expect(r.check(k, 'global', 'dock.all').filter((c) => c.b !== 'dock.all' && c.b !== 'dock.clean').filter((c) => c.kind !== 'shadow')).toEqual([]);
    expect(ozoCommands(actions).some((c) => c.id === 'capture.dock' && !!c.run)).toBe(true);
  });
  test('no two commands clash inside one scope', () => {
    expect(r.conflicts().filter((c) => c.kind === 'clash')).toEqual([]);
  });
  test('known overlaps are reported, not hidden: the tracker\'s F3 and F5 octave keys, and R on the tracker', () => {
    const all = r.conflicts();
    expect(all.some((c) => c.kind === 'reserved' && c.chord === 'F3' && c.a === 'tracker.octave')).toBe(true);
    expect(all.some((c) => c.kind === 'shadow' && c.chord === 'r' && [c.a, c.b].includes('tracker.notes'))).toBe(true);
  });
  test('route scopes', () => {
    expect(scopesFor('/pipip')).toEqual(['page:/pipip', 'tracker']);
    expect(scopesFor('/instruments')).toContain('engine');
  });
});
