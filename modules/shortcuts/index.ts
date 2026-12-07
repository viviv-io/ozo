// The app's one registry (kept on globalThis so a hot update keeps its commands and listener), plus the React hook.
import { useSyncExternalStore } from 'react';
import { createRegistry, localStorageAt, type Registry } from './registry';
import { RESERVED } from './reserved';
import { KEYBOARD_SCOPES } from './ozo';

export * from './registry';
export { RESERVED } from './reserved';

const G = globalThis as { __ozoShortcuts?: Registry };
/** Per machine: overrides live in this browser's localStorage. */
export const shortcuts: Registry = G.__ozoShortcuts ??= createRegistry({ storage: localStorageAt('ozo.shortcuts.v1'), reserved: RESERVED, keyboardScopes: KEYBOARD_SCOPES });

/** Re-render when commands, bindings or scopes change. */
export function useShortcuts(): Registry {
  useSyncExternalStore((f) => shortcuts.subscribe(f), () => shortcuts.version());
  return shortcuts;
}
