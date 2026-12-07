// What drives Holo, in order: a page with its own sound (Generate) when it hands one in; Ableton Live through the ozo
// Link device while Live is linked and playing (its level, a hit on every beat, a harder one on the bar); otherwise
// ozo's shared audio bus. Its own file so HoloLayer, the library runtime and the Holo page all read the same thing
// without an import loop.
import { bus } from '../../modules/audio';
import { liveLink, type LiveFrame } from '../../modules/livelink/client';
import { SILENT, type HoloSignal } from '../../modules/holo/signal';

let override: (() => HoloSignal) | null = null;
/** A page with its own sound (Generate) can drive the shell's Holo; pass null to go back to the shared audio bus. */
export const setHoloSignal = (f: (() => HoloSignal) | null) => { override = f; };
export const holoOverride = () => override;

// ---------- Live ----------
/** Live's frame when it is linked and playing, else null. Read once a frame. */
export function liveFrame(now = performance.now()): LiveFrame | null {
  const f = liveLink.read(now);
  return f.linked && f.playing ? f : null;
}
/** Live as a Holo signal: the meter as level and a band shape, an onset as each beat starts (stronger on the bar).
 *  One per reader, since each keeps the last beat it saw. */
export class LiveSignal {
  private last = -1;
  private sig: HoloSignal = { ...SILENT };
  read(f: LiveFrame): HoloSignal {
    const beat = Math.floor(f.beat);
    const hit = this.last >= 0 && beat !== this.last;
    this.last = beat;
    const l = Math.min(1, f.level), s = this.sig;
    // no spectrum from Live: the bands follow the level, with the low end leading on the beat
    const kick = Math.max(0, 1 - f.phase * 4);
    s.playing = true; s.level = l;
    s.bass = Math.min(1, l * (0.7 + 0.5 * kick)); s.low = l * 0.8; s.mid = l * 0.6; s.high = l * 0.4;
    s.brightness = 0.35 + l * 0.3;
    s.onset = hit ? (f.barPhase < 0.2 ? 1 : 0.6) : 0;
    return s;
  }
  reset() { this.last = -1; }
}

const shell = new LiveSignal();
/** The signal now, by the order above. */
export function holoSignalNow(): HoloSignal {
  if (override) return override();
  const f = liveFrame();
  if (f) return shell.read(f);
  shell.reset();
  return bus.read();
}
