// The page side of the logo's powers: what Holo (the shell's background) does with them. Spark flashes it, Freeze
// holds its breath, Overload sends it wild for a few seconds, and every one hands back exactly the look it took.
// Photosensitivity: no flash comes within 400 ms of the last one (under 3 a second), and the overload is a fast
// blend between looks, never a strobe. Under Reduce Motion the overload is a gentle colour bloom and Freeze is still.
import type { HoloParams } from '../../modules/holo/params';
import { holo, nudge } from '../ui/HoloLayer';
import { arsenal } from '../ui/arsenal';
import { OVERLOAD, type PageHooks } from './powers';
import { bloomLook, stillLook, wildLook } from './looks';
import { comfortMotionReduced, comfortNoFlashing } from 'maia-ui';

// Reduce motion or No flashing (comfort menu, or the OS) keep the gentle versions.
const reduced = () => comfortMotionReduced() || comfortNoFlashing();
export function holoHooks(): PageHooks {
  let lastFlash = 0;
  const flash = (s: number) => {
    const now = performance.now();
    if (now - lastFlash < OVERLOAD.minFlashGapMs) return;
    lastFlash = now;
    if (reduced()) { nudge('hover', s); return; }
    nudge('done', s);
  };
  let before: HoloParams | null = null; // the look a power borrowed, given back exactly
  let wildTimer: ReturnType<typeof setInterval> | undefined;
  const borrow = (f: (p: HoloParams) => HoloParams, seconds: number) => {
    const e = holo();
    if (!e) return;
    before ??= e.params;
    e.setParams(f(before), seconds);
  };
  const giveBack = (seconds: number) => { const e = holo(); if (e && before) e.setParams(before, seconds); before = null; };
  return {
    spark: () => flash(0.6),
    freeze: (on) => { if (reduced()) return; if (on) borrow(stillLook, 0.8); else giveBack(1.0); },
    overload: (on) => {
      clearInterval(wildTimer);
      if (on) {
        if (reduced()) { borrow(bloomLook, 1.5); return; }
        borrow(wildLook, 0.5);
        flash(1);
        // a pulse a beat or so apart while it runs: never faster than the flash gap
        wildTimer = setInterval(() => { flash(0.5); arsenal()?.pulse(0.6); }, 600);
        arsenal()?.pulse(1);
      } else giveBack(reduced() ? 2 : 2.5);
    },
    charge: (amount) => { if (amount > 0.05 && !reduced()) holo()?.nudge('hover', 0.3 + amount); },
  };
}
