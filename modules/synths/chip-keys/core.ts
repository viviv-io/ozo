// pipip on the keys, the pure part: held keys in, one tick of channel states out (the same ChanOut the tracker posts
// to chip-core). No Web Audio here, so the tests run it as is. A tick is a sixtieth of a second, as on the old
// consoles: envelopes, arpeggios, vibrato, PWM and sweeps all move on ticks, levels snap to the chip's volume steps,
// and the core glides each level over 1.5 ms so a tick never clicks.
import { type Adsr, adsrLevel } from '../engine/adsr';
import { midiToHz } from '../engine/types';
import { VoiceAllocator } from '../engine/voices';
import { CHIPS, type Chip, snapDuty, snapVol } from '../chip/chips';
import { WAVES } from '../chip/format';
import { sampleIndex } from '../chip/samples';
import type { ChanOut } from '../chip/sequencer';
import { ARPS, BITS, CHIP_ORDER, KEY_WAVES, RATES } from './params';

export const TICK = 1 / 60;
/** Below this a released voice is silent and its channel is free. */
const SILENT = 1 / 512;

interface Held { note: number; vel: number; t0: number; tOff: number | null; trig: boolean }

const IDLE: ChanOut = { wave: 0, f: 0, v: 0, duty: 0.5, noise: 0, trig: false, sample: -1, ring: false, sync: false, filt: false, cutoff: 20000, res: 0 };

export class ChipKeysCore {
  readonly channels: number;
  private alloc: VoiceAllocator;
  private slots: (Held | null)[];
  bend = 0;
  values: Record<string, number> = {};

  constructor(channels = 8) {
    this.channels = channels;
    this.alloc = new VoiceAllocator(channels);
    this.slots = Array.from({ length: channels }, () => null);
  }

  get chip(): Chip { return CHIPS[CHIP_ORDER[this.values.chip ?? 0] ?? 'nes']; }

  env(): Adsr {
    const g = (k: string) => this.values[`amp.${k}`] ?? 0;
    return { attack: g('attack'), decay: g('decay'), sustain: g('sustain'), release: g('release') };
  }

  /** Output bit depth and rate for chip-core: the crush controls, or the chip's own. */
  output(): { bits: number; rate: number } {
    const b = BITS[this.values['crush.bits'] ?? 0] ?? -1, r = RATES[this.values['crush.rate'] ?? 0] ?? -1;
    return { bits: b >= 0 ? b : this.chip.bits, rate: r >= 0 ? r : this.chip.rate };
  }

  noteOn(note: number, vel: number, now: number): void {
    const { slot } = this.alloc.noteOn(note, now);
    this.slots[slot] = { note, vel, t0: now, tOff: null, trig: true };
  }

  noteOff(note: number, now: number): void {
    const env = this.env();
    const slot = this.alloc.noteOff(note, now, env.release * 2 + 0.05);
    const h = slot === null ? null : this.slots[slot];
    if (h && h.tOff === null) h.tOff = now;
  }

  allOff(): void {
    this.slots.fill(null);
    this.alloc.reset();
  }

  /** Voices still making sound. */
  get active(): number { return this.slots.filter(Boolean).length; }

  /** Every channel's state at `now`. Frees voices that have faded out. */
  tick(now: number): ChanOut[] {
    const v = this.values, chip = this.chip, env = this.env();
    const kw = KEY_WAVES[v.wave ?? 0] ?? KEY_WAVES[0];
    const waveIdx = WAVES.indexOf(kw.wave);
    const sample = kw.wave === 'sample' ? sampleIndex(kw.sample) : kw.wave === 'wave' ? 0 : -1;
    const arp = ARPS[v.arp ?? 0]?.steps ?? [0];
    return this.slots.map((h, i) => {
      if (!h) return IDLE;
      const age = Math.max(0, now - h.t0);
      const ticks = Math.floor(age / TICK);
      const lvl = adsrLevel(env, age, h.tOff === null ? undefined : h.tOff - h.t0) * (0.35 + 0.65 * h.vel);
      if (h.tOff !== null && lvl < SILENT) { this.slots[i] = null; return IDLE; }
      const arpStep = arp[Math.floor(ticks / Math.max(1, v['arp.ticks'] ?? 1)) % arp.length] ?? 0;
      const vibOn = Math.max(0, age - (v['vib.delay'] ?? 0));
      const vib = (v['vib.depth'] ?? 0) * Math.sin(2 * Math.PI * (v['vib.rate'] ?? 5) * vibOn) * Math.min(1, vibOn / 0.15);
      const sweep = (v.sweep ?? 0) * Math.min(ticks, v['sweep.ticks'] ?? 0);
      const pitch = h.note + arpStep + vib + sweep + this.bend;
      const duty = snapDuty(chip, (v.duty ?? 0.5) + (v['pwm.depth'] ?? 0) * Math.sin(2 * Math.PI * (v['pwm.rate'] ?? 0) * age));
      const trig = h.trig;
      h.trig = false;
      return {
        wave: waveIdx,
        f: kw.wave === 'noise' ? midiToHz(pitch) * 16 : midiToHz(pitch),
        v: snapVol(chip, Math.min(1, lvl)),
        duty, noise: 0, trig, sample, ring: false, sync: false,
        filt: chip.filter, cutoff: v['filter.cutoff'] ?? 3000, res: v['filter.res'] ?? 0,
      };
    });
  }
}
