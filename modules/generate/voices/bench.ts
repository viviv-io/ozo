// The worklets' render load, measured outside the browser: the exact DSP code the AudioWorklets run (vovov's
// VoxSynth, pipip's ChipCore), fed the notes Generate would send under each cap, timed per second of audio.
// `bun modules/generate/voices/bench.ts [seconds]` prints one line per case and a JSON summary. Script, no model.
import { ChipCore } from '../../synths/chip/processor.js';
import { VoxSynth } from '../../vox/dsp/synth';
import { STYLES } from '../../vox/data.gen';
import { CAPS, capStyle, partCap } from './caps';
import type { CapMode } from './types';

const SR = 48000, BLOCK = 128;
const seconds = Number(process.argv[2] ?? 10);

function vox(styleId: string, mode: CapMode, part: 'pad' | 'vocal', bpm = 140): { label: string; loadPct: number; voices: number } {
  const s = new VoxSynth(SR);
  const st = STYLES.find((x) => x.id === styleId)!;
  s.setStyle(capStyle(st as never, CAPS[mode].voxStack));
  s.setControls({ mode: part === 'vocal' ? 'pattern' : 'poly', bpm });
  const L = new Float32Array(BLOCK), R = new Float32Array(BLOCK);
  const notes = part === 'pad' ? [59, 62, 66, 69].slice(0, partCap(mode, 'pad', 'vox')) : [57];
  const bar = (60 / bpm) * 4;
  let most = 0;
  const t0 = performance.now();
  for (let n = 0, t = 0; t < seconds; n++, t = (n * BLOCK) / SR) {
    if (Math.floor(t / bar) !== Math.floor(((n - 1) * BLOCK) / SR / bar) || n === 0) { for (const k of notes) s.noteOff(k); for (const k of notes) s.noteOn(k, 0.8); }
    s.process(L, R);
    most = Math.max(most, s.activeVoices);
  }
  const ms = performance.now() - t0;
  return { label: `vovov ${part} ${styleId} (${mode}: ${notes.length} notes, stack ${CAPS[mode].voxStack})`, loadPct: Math.round((ms / 1000 / seconds) * 1000) / 10, voices: most };
}

function chip(channels: number): { label: string; loadPct: number; voices: number } {
  const c = new ChipCore(SR, channels);
  const L = new Float32Array(BLOCK), R = new Float32Array(BLOCK);
  const step = 60 / 125 / 4;
  for (let t = 0, i = 0; t < seconds; t += step, i++) {
    const ch = new Array(channels);
    ch[i % channels] = { wave: 0, f: 440 * 2 ** ((i % 7) / 12), v: 0.8, duty: 0.125, noise: 0, trig: true, sample: -1, ring: false, sync: false, filt: false, cutoff: 0, res: 0 };
    c.push(Math.round(t * SR), ch);
  }
  const t0 = performance.now();
  for (let n = 0; n * BLOCK < seconds * SR; n++) c.process(L, R);
  const ms = performance.now() - t0;
  return { label: `pipip ${channels} channels of 16th arps`, loadPct: Math.round((ms / 1000 / seconds) * 1000) / 10, voices: channels };
}

const rows = [
  vox('choir_pad_dark_ooh', 'studio', 'pad'),
  vox('choir_pad_dark_ooh', 'stream', 'pad'),
  vox('choir_pad_aah', 'stream', 'pad'),
  vox('ambient_slow_vowel_bloom', 'studio', 'vocal', 70),
  vox('ambient_slow_vowel_bloom', 'stream', 'vocal', 70),
  vox('hyperpop_glitch_stutter', 'stream', 'vocal', 160),
  vox('halftime_dark_growl_vowel', 'stream', 'vocal', 145),
  vox('ukg_pitched_shuffle_chops', 'stream', 'vocal', 132),
  chip(3),
];
for (const r of rows) console.log(`${r.loadPct.toFixed(1).padStart(6)}% of one core  ${r.voices} voices  ${r.label}`);
console.log(JSON.stringify({ seconds, rows }));
