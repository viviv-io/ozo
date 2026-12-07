// ozo themes: viviv dark is the default, keeps the Timeline's area colours, passes AA, and engine overrides win.
import { describe, expect, test } from 'bun:test';
import { checkContrast, resolveTheme, setThemeChoice } from 'maia-ui';
import { registry, store, themeFor, trackHex, VIVIV_DARK } from './index';

describe('ozo themes', () => {
  test('viviv dark is the default and dark', () => {
    expect(themeFor().theme.id).toBe('viviv-dark');
    expect(themeFor().theme.type).toBe('dark');
    expect(registry.list()[0].id).toBe('viviv-dark');
  });
  test('its clip palette starts with the Timeline area colours and the ecto accent', () => {
    const t = resolveTheme(VIVIV_DARK);
    expect(t.colors['accent.primary']).toBe('#7cf3ff');
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => trackHex(i, t))).toEqual(['#7cf3ff', '#8fd0ff', '#a99bff', '#d39cf2', '#ff8fd6', '#ffb2b0', '#ffd59a']);
  });
  test('viviv dark passes every contrast rule', () => {
    expect(checkContrast(resolveTheme(VIVIV_DARK))).toEqual([]);
  });
  test('an engine override beats the global theme', () => {
    store.set(setThemeChoice(setThemeChoice(store.get(), 'global', 'nord'), { engine: 'pipip' }, 'dracula'));
    expect(themeFor('pipip').theme.id).toBe('dracula');
    expect(themeFor('sub37').theme.id).toBe('nord');
    store.set(setThemeChoice(setThemeChoice(store.get(), 'global', null), { engine: 'pipip' }, null));
    expect(themeFor('pipip').theme.id).toBe('viviv-dark');
  });
});
