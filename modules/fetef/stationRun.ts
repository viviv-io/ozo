// What a starfield result does when picked. Navigation and one-shot intents only: a palette action never calls a
// route that changes anything. The Site PIN card reads an intent when it mounts (or while it is on screen) and does the
// same as its own buttons: Show reads the Keychain, Copy copies, Reset opens its confirm dialog.
import { effectOf, resolveEffect, stationLinks, type Effect } from './starfield';

export type PinIntent = 'show' | 'copy' | 'reset';
interface Box { pin: PinIntent | null; scroll: string | null; subs: Set<() => void> }
const G = globalThis as { __ozoStationIntent?: Box };
const box = (G.__ozoStationIntent ??= { pin: null, scroll: null, subs: new Set() });

export const intents = {
  subscribe: (f: () => void) => { box.subs.add(f); return () => { box.subs.delete(f); }; },
  /** Reads and clears the Site PIN intent: each ask is acted on once. */
  takePin(): PinIntent | null { const p = box.pin; box.pin = null; return p; },
  setPin(p: PinIntent) { box.pin = p; box.subs.forEach((f) => f()); },
};

export interface Deps { navigate(route: string): void; open(url: string): void; links?: Record<string, string> }

/** Runs an action by id. Returns whether fetef should close. */
export function runStationAction(id: string, d: Deps): boolean {
  const raw = effectOf(id);
  if (!raw) return false;
  const eff: Effect = resolveEffect(raw, d.links ?? (typeof location === 'undefined' ? {} : stationLinks(location)));
  if ('open' in eff) { d.open(eff.open); return true; }
  if ('pin' in eff) { intents.setPin(eff.pin); d.navigate(eff.go); return true; }
  d.navigate(eff.go);
  return true;
}
