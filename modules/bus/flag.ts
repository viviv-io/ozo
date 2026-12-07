// The migration flag: sources (the Instruments player, Generate, the shared player) mount on the routing core only
// while it is on, so the old direct-to-speakers paths stay the default until the owner has tried it. Saved on this
// machine; takes effect for engines started after the change (a reload applies it everywhere).
export const BUS_FLAG_KEY = 'ozo.bus.route';

export function busRouted(): boolean {
  try { return globalThis.localStorage?.getItem(BUS_FLAG_KEY) === 'on'; } catch { return false; }
}
export function setBusRouted(on: boolean): void {
  try { globalThis.localStorage?.setItem(BUS_FLAG_KEY, on ? 'on' : 'off'); } catch { /* private mode */ }
}
