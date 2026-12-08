// The Streams page's ozo fm station grid, the pure half (tested): what each of the seventeen tiles says on the stream.
// Synced stations read fm's shared clock (modules/ozo-fm/StationList.tsx's tileNow, the same words as ozo fm); the
// stream's own live station says whether it is on air and whether the stream plays its own mix now; the studio songs
// station plays on a stream of its own, so it can't be tuned here.
import { tileNow } from '../../../../modules/ozo-fm/StationList';
import type { StationDef } from '../../../../modules/ozo-fm/stations';

/** The live tile that stands for the stream's own mix (the genre blend or Generate). */
export const OWN_MIX = 'ozo-live';

export interface TileView { state: 'synced' | 'live' | 'off'; stateLabel: string; now: string; tunable: boolean; current: boolean }

export function tileView(s: StationDef, now: number, tuned: string | null, onAir: boolean): TileView {
  const current = (tuned ?? OWN_MIX) === s.id;
  if (s.kind === 'synced') return { ...tileNow(s, now, undefined), stateLabel: current ? 'On the stream now' : 'Playing now', tunable: true, current };
  if (s.id === OWN_MIX) return { state: onAir ? 'live' : 'off', stateLabel: onAir ? 'On air' : 'Off air', now: current ? "The stream's own mix: the genre blend" : 'Back to the genre blend', tunable: true, current };
  return { state: 'off', stateLabel: 'Its own stream', now: 'Plays on a stream of its own, not here', tunable: false, current: false };
}

/** The Auto blend line under the button. */
export function autoLine(o: { auto: boolean; on: boolean; tuned: string | null; everyStops: number; takesOverAt: number | null; at: (t: number) => string }): string {
  if (o.auto) return o.tuned ? `Moving to a neighbouring station every ${o.everyStops} section${o.everyStops === 1 ? '' : 's'}, on a bar line. Pick a station to steer again.` : 'Playing the genre blend, moving on by itself. Pick a station to steer again.';
  if (!o.on) return 'Off: the stream stays where you put it.';
  return o.takesOverAt ? `You're steering. Auto blend comes back at ${o.at(o.takesOverAt)} if nothing is touched.` : "You're steering.";
}
