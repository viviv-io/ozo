// The retro pack's sounds, synthesised from scratch in plain TypeScript (no samples, nobody else's recordings): projector
// whirr, radio tuning sweeps, a teletype, tube hum, tape start and stop, a vinyl run-in, two newsreel fanfare stingers,
// and lofi dusty drums and keys. Every sound is seeded, so a render is the same every time; the page plays them
// straight from here (an AudioBuffer), and `tools/render-sounds.ts` writes the same samples as WAVs for staging.
// The old-time colour comes from yesey (fx/effects/retro.ts), the same chain the FX rack runs, not a second copy.
import { RetroDsp, RETRO_PARAMS } from '../fx/effects/retro';
import { fit } from '../synths/engine/types';

export const SR = 48000;
export interface Stereo { left: Float32Array; right: Float32Array; sampleRate: number }

export interface RetroSound {
  id: string;
  name: string;
  /** What it is, in a line (the pad's tooltip and the staging "why"). */
  line: string;
  /** Pool type for staging: fx, tex, brk, syn, hit. */
  type: 'fx' | 'tex' | 'brk' | 'syn' | 'hit';
  tags: string;
  bpm?: number;
  key?: string;
  /** Plays as a seamless loop on the page. */
  loop?: boolean;
  make(): Stereo;
  /** The same loop before yesey, for playing through the live filter (the page's bed). */
  dry?(): Stereo;
}

// ---- small helpers ----------------------------------------------------------------------------------------------

class Rand {
  private s: number;
  constructor(seed: number) { this.s = (seed * 2654435761) >>> 0 || 1; }
  next(): number { let x = this.s; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.s = x >>> 0; return (this.s / 4294967296) * 2 - 1; }
  unit(): number { return (this.next() + 1) / 2; }
}
const TAU = Math.PI * 2;
const len = (sec: number) => Math.round(sec * SR);
const mono = (x: Float32Array): Stereo => ({ left: x, right: x.slice(), sampleRate: SR });
const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** A one-pole low-pass run over a buffer in place. */
function lp1(x: Float32Array, hz: number): Float32Array { const g = 1 - Math.exp(-TAU * hz / SR); let s = 0; for (let i = 0; i < x.length; i++) { s += (x[i]! - s) * g; x[i] = s; } return x; }
function hp1(x: Float32Array, hz: number): Float32Array { const g = 1 - Math.exp(-TAU * hz / SR); let s = 0; for (let i = 0; i < x.length; i++) { s += (x[i]! - s) * g; x[i] = x[i]! - s; } return x; }
/** A resonant band-pass (two-pole) over a buffer in place, at a fixed centre. */
function bp(x: Float32Array, hz: number, q: number): Float32Array {
  const w = TAU * hz / SR, al = Math.sin(w) / (2 * q), a0 = 1 + al;
  const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i]!; const y = b0 * v + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; }
  return x;
}
function noise(n: number, r: Rand): Float32Array { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = r.next(); return o; }
/** Mix `src` into `dst` at a sample offset with a gain. */
function add(dst: Float32Array, src: Float32Array, at: number, gain = 1): void { for (let i = 0; i < src.length && at + i < dst.length; i++) if (at + i >= 0) dst[at + i]! += src[i]! * gain; }
/** Fade the ends (ms) so nothing clicks; for loops, crossfade the tail into the head instead. */
function fades(x: Float32Array, inMs = 5, outMs = 30): Float32Array {
  const a = Math.round(inMs * SR / 1000), b = Math.round(outMs * SR / 1000);
  for (let i = 0; i < a && i < x.length; i++) x[i]! *= i / a;
  for (let i = 0; i < b && i < x.length; i++) x[x.length - 1 - i]! *= i / b;
  return x;
}
/** Make a buffer loop seamlessly: render `extra` seconds longer, then fold the extra over the start with a crossfade. */
function loopFold(x: Float32Array, loopLen: number): Float32Array {
  const out = x.slice(0, loopLen); const over = x.length - loopLen;
  for (let i = 0; i < over; i++) { const t = i / over; out[i] = out[i]! * t + x[loopLen + i]! * (1 - t); }
  return out;
}
/** Run a stereo buffer through yesey with the given values (the same DSP the rack uses). */
export function throughYesey(s: Stereo, values: Record<string, number>): Stereo {
  const d = new RetroDsp(SR);
  for (const p of RETRO_PARAMS) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  const L = s.left.slice(), R = s.right.slice();
  for (let i = 0; i < L.length; i += 128) { const n = Math.min(128, L.length - i); d.process(L.subarray(i, i + n), R.subarray(i, i + n), n); }
  return { left: L, right: R, sampleRate: SR };
}
/** Scale so the peak sits at `db` dBFS. */
export function normalise(s: Stereo, db = -1): Stereo {
  let p = 0; for (const ch of [s.left, s.right]) for (const v of ch) p = Math.max(p, Math.abs(v));
  const g = p > 0 ? 10 ** (db / 20) / p : 1;
  for (const ch of [s.left, s.right]) for (let i = 0; i < ch.length; i++) ch[i]! *= g;
  return s;
}

// ---- the sounds -------------------------------------------------------------------------------------------------

/** A film projector: the motor's hum and whine, the shutter's chatter at 24 frames a second, the fan's air. 4 s loop. */
function projector(): Stereo {
  const r = new Rand(11), L = len(4), n = L + len(0.25);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    x[i] = Math.sin(TAU * 60 * t) * 0.05 + Math.sin(TAU * 120 * t) * 0.04 + Math.sin(TAU * 1440 * t + Math.sin(TAU * 3 * t)) * 0.006;
  }
  const air = lp1(hp1(noise(n, r), 200), 2500); add(x, air, 0, 0.05);
  // the claw and shutter: a double click each frame, slightly uneven
  for (let f = 0; f * SR / 24 < n; f++) {
    const at = Math.round(f * SR / 24 + r.next() * 30);
    const click = bp(noise(len(0.012), r), 2200 + r.next() * 300, 3); fades(click, 0.2, 10);
    add(x, click, at, 0.5); add(x, click, at + len(0.018), 0.25);
  }
  return mono(loopFold(x, L));
}

/** Turning an old radio dial: heterodyne whistles slide past, static swells between stations, two stations flash by. */
function radioSweep(): Stereo {
  const r = new Rand(23), n = len(4);
  const x = new Float32Array(n);
  let ph = 0, ph2 = 0;
  const stations = [1.1, 2.6];
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const dial = t / 4; // 0..1 across the band
    // the whistle: beat between the tuned frequency and each carrier
    let whistle = 0, near = 0;
    for (const s of stations) { const off = (t - s) * 2200; near = Math.max(near, Math.exp(-((t - s) ** 2) / 0.02)); whistle += Math.sin(ph * (1 + 0 * s)) * Math.exp(-Math.abs(off) / 1800) * 0.3; }
    ph += TAU * Math.abs(((t % 1.5) - 0.75) * 3000 + 80) / SR;
    ph2 += TAU * (200 + 50 * Math.sin(TAU * 0.5 * t)) / SR;
    // a station: a chord that comes in clear for a moment
    const music = near * (Math.sin(ph2) * 0.2 + Math.sin(ph2 * 1.5) * 0.12 + Math.sin(ph2 * 2.01) * 0.08);
    x[i] = whistle * (1 - near * 0.8) + music + dial * 0;
  }
  const st = bp(noise(n, r), 1500, 0.7);
  for (let i = 0; i < n; i++) { const t = i / SR; const near = stations.reduce((m, s) => Math.max(m, Math.exp(-((t - s) ** 2) / 0.02)), 0); x[i]! += st[i]! * 0.25 * (1 - near * 0.85) * (0.6 + 0.4 * Math.sin(TAU * 0.9 * t + 1)); }
  return throughYesey(mono(fades(x, 30, 200)), { mode: 0, amount: 0.9, noise: 1 });
}

/** A teletype printing a line: uneven mechanical clacks, the motor under them, a bell at the end of the line. */
function teletype(): Stereo {
  const r = new Rand(37), n = len(4);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin(TAU * 50 * i / SR) * 0.02 + Math.sin(TAU * 100 * i / SR) * 0.015;
  add(x, lp1(noise(n, r), 600), 0, 0.03);
  let t = 0.15;
  while (t < 3.2) {
    const hit = bp(noise(len(0.03), r), 1800 + r.unit() * 1400, 4); fades(hit, 0.1, 25);
    const thud = bp(noise(len(0.04), r), 300, 2); fades(thud, 0.1, 35);
    add(x, hit, len(t), 0.6 + r.unit() * 0.3); add(x, thud, len(t), 0.4);
    t += r.unit() < 0.12 ? 0.18 : 1 / 10 + r.next() * 0.008; // ten characters a second, a pause between words
  }
  // the bell
  const bell = new Float32Array(len(0.8));
  for (let i = 0; i < bell.length; i++) { const tt = i / SR; bell[i] = (Math.sin(TAU * 2093 * tt) + 0.5 * Math.sin(TAU * 5230 * tt)) * Math.exp(-tt * 5) * 0.3; }
  add(x, bell, len(3.25));
  return mono(fades(x, 5, 100));
}

/** A valve amp warming up and idling: mains hum and its harmonics, filament hiss, a faint buzz. 4 s loop. */
function tubeHum(): Stereo {
  const r = new Rand(41), L = len(4), n = L + len(0.25);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR, a = TAU * 60 * t;
    x[i] = Math.sin(a) * 0.2 + Math.sin(2 * a) * 0.12 + Math.sin(3 * a) * 0.05 + Math.sin(5 * a) * 0.02 + Math.tanh(Math.sin(2 * a) * 3) * 0.015;
  }
  add(x, hp1(noise(n, r), 3000), 0, 0.02);
  return mono(loopFold(x, L));
}

/** A lofi keys chord (Fmaj9) to play through the tape: soft electric-piano tines. */
function epChord(sec: number, notes: number[], seed: number): Float32Array {
  const r = new Rand(seed), n = len(sec), x = new Float32Array(n);
  for (const m of notes) {
    const f = midiHz(m), d = r.unit() * 0.012;
    for (let i = 0; i < n; i++) {
      const t = i / SR - d; if (t < 0) continue;
      const env = Math.exp(-t * 1.2), tine = Math.exp(-t * 9);
      x[i]! += (Math.sin(TAU * f * t + Math.sin(TAU * f * 2 * t) * 1.2 * tine) * env + Math.sin(TAU * f * 4.01 * t) * 0.15 * tine) * 0.12;
    }
  }
  return x;
}

/** Tape start or stop: the chord at a speed that ramps from still to play (or back), pitch and time together. */
function tapeRamp(start: boolean): Stereo {
  const src = epChord(3, [53, 57, 60, 64, 67], 5);
  const n = len(start ? 1.6 : 2.2), x = new Float32Array(n);
  const rampS = start ? 0.45 : 1.6;
  let pos = start ? 0 : SR * 0.3;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const k = start ? Math.min(1, t / rampS) : Math.max(0, 1 - t / rampS);
    const speed = start ? Math.sin(k * Math.PI / 2) ** 2 : 0.5 - 0.5 * Math.cos(k * Math.PI); // raised-cosine ramps
    const j = Math.floor(pos), f = pos - j;
    x[i] = j + 1 < src.length ? (src[j]! * (1 - f) + src[j + 1]! * f) * Math.min(1, speed * 4) : 0;
    pos += speed;
  }
  const s = throughYesey(mono(fades(x, 2, start ? 300 : 20)), { mode: 3, amount: 0.7 });
  return s;
}

/** A needle dropping onto a record: the thump, the run-in groove's swish turning at 33 rpm, crackle, then the first chord. */
function vinylRunIn(): Stereo {
  const r = new Rand(59), n = len(4), x = new Float32Array(n);
  const thump = new Float32Array(len(0.25));
  for (let i = 0; i < thump.length; i++) { const t = i / SR; thump[i] = Math.sin(TAU * (55 + 60 * Math.exp(-t * 30)) * t) * Math.exp(-t * 18) * 0.5; }
  add(x, thump, len(0.1));
  const swish = bp(noise(n, r), 900, 0.8);
  for (let i = 0; i < n; i++) { const t = i / SR; x[i]! += swish[i]! * 0.06 * (0.6 + 0.4 * Math.sin(TAU * (33.3 / 60) * t)) * Math.min(1, t * 10) * (t < 2.3 ? 1 : Math.max(0, 1 - (t - 2.3) * 3)); }
  add(x, epChord(1.7, [53, 60, 64, 69], 9), len(2.3), 1);
  return throughYesey(mono(fades(x, 1, 150)), { mode: 4, amount: 0.9, noise: 1.4, seed: 13 });
}

/** A brass-like voice (saws through a closing filter, vibrato after the attack) for the fanfares. */
function brass(n: number, hz: number, at: number, dur: number, out: Float32Array, gain: number, r: Rand): void {
  const m = len(dur), y = new Float32Array(m);
  let ph1 = r.unit(), ph2 = r.unit(), s = 0, s2 = 0;
  for (let i = 0; i < m; i++) {
    const t = i / SR;
    const vib = 1 + Math.sin(TAU * 5.5 * t) * 0.006 * Math.min(1, Math.max(0, (t - 0.15) * 4));
    ph1 = (ph1 + hz * vib / SR) % 1; ph2 = (ph2 + hz * 1.004 * vib / SR) % 1;
    const saw = (ph1 * 2 - 1) + (ph2 * 2 - 1);
    const env = Math.min(1, t / 0.03) * (t > dur - 0.08 ? Math.max(0, (dur - t) / 0.08) : 1) * (0.8 + 0.2 * Math.exp(-t * 6));
    const cut = 600 + 3200 * Math.exp(-t * 2.5) * env;
    const g = 1 - Math.exp(-TAU * cut / SR);
    s += (saw - s) * g; s2 += (s - s2) * g;
    y[i] = s2 * env;
  }
  add(out, y, at, gain);
  void n;
}

/** Newsreel stingers: a bright headline fanfare, and a falling sign-off. Through the gramophone horn. */
function fanfare(kind: 'headline' | 'signoff'): Stereo {
  const r = new Rand(kind === 'headline' ? 71 : 73), n = len(kind === 'headline' ? 3.2 : 3.6), x = new Float32Array(n);
  // C major: a call (G C E G) then the held chord; the sign-off falls (G E C) to a held C with an added sixth
  const call = kind === 'headline' ? [[67, 0, 0.16], [72, 0.17, 0.16], [76, 0.34, 0.16], [79, 0.51, 0.5], [76, 1.05, 0.14], [79, 1.2, 1.6]] : [[79, 0, 0.3], [76, 0.32, 0.3], [72, 0.64, 0.3], [74, 0.96, 0.22], [72, 1.2, 2.0]];
  for (const [m, at, d] of call) brass(n, midiHz(m!), len(at!), d!, x, 0.22, r);
  const chordAt = kind === 'headline' ? 1.2 : 1.2, chordDur = kind === 'headline' ? 1.6 : 2.0;
  const chord = kind === 'headline' ? [48, 55, 60, 64] : [48, 55, 57, 64];
  for (const m of chord) brass(n, midiHz(m), len(chordAt), chordDur, x, 0.14, r);
  // a timpani roll under the held chord
  for (let k = 0; k < 18; k++) {
    const t0 = chordAt + k * 0.06, h = new Float32Array(len(0.25));
    for (let i = 0; i < h.length; i++) { const t = i / SR; h[i] = Math.sin(TAU * 98 * t * (1 + 0.04 * Math.exp(-t * 20))) * Math.exp(-t * 9) * (0.3 + k / 30); }
    add(x, h, len(t0), 0.2);
  }
  return throughYesey(mono(fades(x, 2, 250)), { mode: 1, amount: 0.75, noise: 0.8, wobble: 0.6 });
}

/** Lofi dusty drums: a swung boom-bap bar pair at 84 BPM, soft kick, papery snare, closed hats; through the Lofi knob. */
export const LOFI_BPM = 84;
function lofiDrums(dry = false): Stereo {
  const r = new Rand(83), beat = 60 / LOFI_BPM, bars = 2, L = len(beat * 4 * bars), x = new Float32Array(L + len(0.5));
  const kick = (): Float32Array => { const k = new Float32Array(len(0.4)); for (let i = 0; i < k.length; i++) { const t = i / SR; k[i] = Math.sin(TAU * (48 + 90 * Math.exp(-t * 35)) * t) * Math.exp(-t * 7); } return k; };
  const snare = (): Float32Array => { const s = bp(noise(len(0.3), r), 1900, 0.9); for (let i = 0; i < s.length; i++) { const t = i / SR; s[i] = s[i]! * Math.exp(-t * 14) * 1.4 + Math.sin(TAU * 185 * t) * Math.exp(-t * 25) * 0.5; } return s; };
  const hat = (open: boolean): Float32Array => { const h = hp1(noise(len(open ? 0.25 : 0.06), r), 7000); for (let i = 0; i < h.length; i++) h[i]! *= Math.exp(-(i / SR) * (open ? 12 : 60)); return h; };
  const swing = (step: number) => (step % 2 === 1 ? 0.16 * beat / 2 : 0); // 16th swing
  const K = [0, 7, 10, 16, 23, 26], S = [4, 12, 20, 28];
  for (let st = 0; st < 16 * bars / 2 * 2; st++) {
    const at = len(st * beat / 4 + swing(st) / 1) + Math.round(r.next() * 40);
    if (K.includes(st)) add(x, kick(), at, 0.9);
    if (S.includes(st)) add(x, snare(), at + len(0.012), 0.55);
    if (st % 2 === 0) add(x, hat(st % 8 === 6), at, st % 4 === 0 ? 0.22 : 0.14);
    else if (r.unit() < 0.4) add(x, hat(false), at, 0.07);
  }
  const s: Stereo = { left: loopFold(x, L), right: loopFold(x.slice(), L), sampleRate: SR };
  return dry ? s : throughYesey(s, { mode: 5, amount: 0.55, tone: -0.15 });
}

/** Lofi keys: four bars of soft electric piano (Fmaj9, Em7, Dm9, Cmaj7) at 84 BPM, through worn tape. */
function lofiKeys(dry = false): Stereo {
  const beat = 60 / LOFI_BPM, bar = beat * 4, L = len(bar * 4), x = new Float32Array(L + len(1));
  const chords = [[53, 57, 60, 64, 67], [52, 55, 59, 62], [50, 57, 60, 64, 65], [48, 55, 59, 64]];
  chords.forEach((c, i) => { add(x, epChord(bar + 1, c, 100 + i), len(i * bar), 0.9); add(x, epChord(bar * 0.5, c.slice(2).map((m) => m + 12), 200 + i), len(i * bar + beat * 2.5), 0.25); });
  const s: Stereo = { left: loopFold(x, L), right: loopFold(x.slice(), L), sampleRate: SR };
  return dry ? s : throughYesey(s, { mode: 3, amount: 0.7, tone: -0.2, wobble: 1.2 });
}

export const RETRO_SOUNDS: readonly RetroSound[] = [
  { id: 'projector', name: 'projector whirr', type: 'tex', loop: true, tags: 'retro, film, projector, texture, loop, mechanical', line: 'A film projector running: motor hum, the shutter chattering at 24 frames a second, the fan. A seamless 4 s loop.', make: projector },
  { id: 'radio-tune', name: 'radio tuning sweep', type: 'fx', tags: 'retro, radio, tuning, static, sweep, am', line: 'Turning an old AM dial: whistles slide past, static swells, two stations flash by.', make: radioSweep },
  { id: 'teletype', name: 'teletype line', type: 'fx', tags: 'retro, news, teletype, mechanical, clicks, bell', line: 'A newsroom teletype printing a line: uneven clacks over the motor, the bell at the end.', make: teletype },
  { id: 'tube-hum', name: 'tube hum', type: 'tex', loop: true, tags: 'retro, hum, valve, tube, texture, loop, drone', line: 'A valve amp idling: 60 Hz mains hum and its harmonics with filament hiss. A seamless 4 s loop.', make: tubeHum },
  { id: 'tape-start', name: 'tape start', type: 'fx', tags: 'retro, tape, start, riser, lofi', line: 'A tape deck starting up under a soft Fmaj9: pitch and speed rise from still to play.', key: 'F', make: () => tapeRamp(true) },
  { id: 'tape-stop', name: 'tape stop', type: 'fx', tags: 'retro, tape, stop, transition, lofi', line: 'A tape deck stopping under the same chord: it slows to a halt over 1.6 s.', key: 'F', make: () => tapeRamp(false) },
  { id: 'vinyl-runin', name: 'vinyl run-in', type: 'fx', tags: 'retro, vinyl, needle, crackle, intro', line: 'A needle drop: the thump, the run-in groove turning at 33 rpm with crackle, then the first chord.', key: 'F', make: vinylRunIn },
  { id: 'fanfare-headline', name: 'newsreel fanfare headline', type: 'hit', tags: 'retro, newsreel, fanfare, brass, stinger, 1930s', line: 'A bright newsreel headline stinger in C: a brass call, the held chord and a timpani roll, through a 78 rpm horn.', key: 'C', make: () => fanfare('headline') },
  { id: 'fanfare-signoff', name: 'newsreel fanfare sign-off', type: 'hit', tags: 'retro, newsreel, fanfare, brass, stinger, outro', line: 'The sign-off: a falling brass line to a held C6 chord with a timpani roll, through a 78 rpm horn.', key: 'C', make: () => fanfare('signoff') },
  { id: 'lofi-drums', name: 'lofi dusty drums', type: 'brk', loop: true, bpm: LOFI_BPM, tags: 'lofi, drums, boom bap, dusty, swing, loop', line: 'Two swung boom-bap bars at 84 BPM (soft kick, papery snare, hats) through yesey\'s Lofi knob.', make: () => lofiDrums(), dry: () => lofiDrums(true) },
  { id: 'lofi-keys', name: 'lofi keys', type: 'syn', loop: true, bpm: LOFI_BPM, key: 'C', tags: 'lofi, keys, electric piano, chords, tape, loop', line: 'Four bars of soft electric piano (Fmaj9, Em7, Dm9, Cmaj7) at 84 BPM through worn tape.', make: () => lofiKeys(), dry: () => lofiKeys(true) },
];

export const soundById = (id: string): RetroSound | undefined => RETRO_SOUNDS.find((s) => s.id === id);

/** Render one sound, peak-normalised to -1 dBFS, cached (they take a moment to synthesise). */
const cache = new Map<string, Stereo>();
export function renderSound(id: string, dry = false): Stereo | null {
  const s = soundById(id); if (!s) return null;
  const key = `${id}${dry && s.dry ? ':dry' : ''}`;
  let v = cache.get(key);
  if (!v) { v = normalise(dry && s.dry ? s.dry() : s.make(), -1); cache.set(key, v); }
  return v;
}
