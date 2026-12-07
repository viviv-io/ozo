// The pops panel's quiet interface sound (from the open-and-close pass: a short pluck as it opens, a softer one as it
// closes, -24 dBFS peak). Off by default; the person switches it on in the panel's header. No sound at all under Reduce
// Motion or Performance mode, and only after a press (the browser would refuse it before one anyway).
import { SOUND_KEY } from './library';

let ctx: AudioContext | null = null;
const calm = () => typeof document !== 'undefined' && (document.documentElement.dataset.motion === 'reduce' || document.documentElement.dataset.performance === 'on');

export const panelSound = {
  enabled(): boolean { try { return localStorage.getItem(SOUND_KEY) === 'on'; } catch { return false; } },
  set(on: boolean): void { try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch { /* memory only */ } },
  /** A short sine pluck: falls from `from` to `to` Hz over `len` seconds. */
  play(opening: boolean): void {
    if (!panelSound.enabled() || calm() || typeof AudioContext === 'undefined') return;
    try {
      ctx ??= new AudioContext();
      const t = ctx.currentTime;
      const o = ctx.createOscillator(), g = ctx.createGain();
      const [from, to, len] = opening ? [520, 300, 0.18] : [340, 200, 0.14];
      o.type = 'sine'; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.063, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.04);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + len + 0.06);
    } catch { /* no audio: stay quiet */ }
  },
};
