// Offline level check of the bass presets (6 Dec 2026). Renders each preset of the three engines that run without a
// browser (wubuw, ziriz, polop) through its own core, then through its kerek chain (FxRack, the same DSP the worklet
// runs), and measures peak, RMS, brightness (spectral centroid) and sub against mids. wawaw and tabat are built from
// Web Audio nodes, so they are checked in headless Brave (check-browser.ts). Nobody has listened to these renders.
//
//   bun modules/synths/bass/check.ts [--wav <dir>] [--csv <file>]
// Phrase per preset: B (MIDI 47; about 62 Hz with the presets' octave down, the range of his takes) held 1.6 s, B an
// octave up for 0.3 s, back to B (tied, for glide) for 0.7 s,
// then 0.8 s of tail. Fails (exit 1) when a preset is silent (peak under -40 dBFS) or clips (any sample past 1).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FxRack } from '../../fx/rack';
import { effectByType } from '../../fx/effects/index';
import { defaults } from '../engine/types';
import { compilePatch } from '../fm/patch';
import { PARAMS as FM_PARAMS } from '../fm/params';
import { FmVoice } from '../fm/processor.js';
import { PARAMS as MACRO_PARAMS } from '../macro-osc/params';
import { MacroCore } from '../macro-osc/processor.js';
import { wasmModule } from '../wasm-dsp/testing';
import { PARAMS as SUB_PARAMS } from '../sub37/params';
import { Sub37Core } from '../sub37/processor.js';
import { BASS_BY_INSTRUMENT, type BassPreset } from './index';
import { VOICE_PEAK } from '../fm/engine';

const SR = 48000;
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const WAV = arg('--wav');
const CSV = arg('--csv');
if (WAV) mkdirSync(WAV, { recursive: true });

interface Ev { at: number; on?: number; off?: number }
const PHRASE: Ev[] = [{ at: 0, on: 47 }, { at: 1.6, on: 59 }, { at: 1.6, off: 47 }, { at: 1.9, on: 47 }, { at: 1.9, off: 59 }, { at: 2.6, off: 47 }];
const LEN = 3.4;

function renderSub37(v: Record<string, number>): Float32Array {
  const c = new Sub37Core(SR, { ...defaults(SUB_PARAMS), ...v });
  const out = new Float32Array(Math.round(LEN * SR));
  let k = 0, pos = 0;
  for (const e of PHRASE) {
    const at = Math.round(e.at * SR);
    if (at > pos) { c.render(out, pos, at); pos = at; }
    if (e.on !== undefined) c.noteOn(e.on, 0.9);
    if (e.off !== undefined) c.noteOff(e.off);
    k++;
  }
  c.render(out, pos, out.length);
  return out;
}

function renderFm(v: Record<string, number>): Float32Array {
  const vals = { ...defaults(FM_PARAMS), ...v };
  const out = new Float32Array(Math.round(LEN * SR));
  // Monophonic phrase for the check: one voice per note, summed, each released at its off time.
  const notes: { note: number; on: number; off: number }[] = [{ note: 47, on: 0, off: 1.6 }, { note: 59, on: 1.6, off: 1.9 }, { note: 47, on: 1.9, off: 2.6 }];
  for (const n of notes) {
    const voice = new FmVoice(SR, compilePatch(vals, n.note, 0.9));
    const buf = new Float32Array(out.length - Math.round(n.on * SR));
    for (let i = 0; i < buf.length; i += 128) {
      if (i >= (n.off - n.on) * SR) voice.gateOff();
      voice.render(buf, i, Math.min(buf.length, i + 128));
    }
    const o = Math.round(n.on * SR);
    for (let i = 0; i < buf.length; i++) out[o + i] += buf[i]! * VOICE_PEAK;
  }
  return out;
}

const MOD = wasmModule(new URL('../macro-osc/macro-osc.wasm', import.meta.url));
function renderMacro(v: Record<string, number>): Float32Array {
  const c = new MacroCore(MOD, SR, { ...defaults(MACRO_PARAMS), ...v });
  const Q = c.Q as number;
  const n = Math.ceil((LEN * SR) / Q);
  const out = new Float32Array(n * Q);
  const mix = new Float32Array(Q), o1 = new Float32Array(Q), o2 = new Float32Array(Q);
  let e = 0;
  for (let q = 0; q < n; q++) {
    while (e < PHRASE.length && PHRASE[e]!.at * SR <= q * Q) {
      const ev = PHRASE[e++]!;
      if (ev.on !== undefined) c.noteOn(ev.on, 0.9);
      if (ev.off !== undefined) c.noteOff(ev.off);
    }
    c.loadCv(null);
    c.render(mix, o1, o2);
    out.set(mix, q * Q);
  }
  return out;
}

const RENDER: Record<string, (v: Record<string, number>) => Float32Array> = { sub37: renderSub37, fm: renderFm, 'macro-osc': renderMacro };

function throughChain(p: BassPreset, x: Float32Array): Float32Array {
  if (!p.chain) return x;
  const rack = new FxRack(SR, effectByType);
  rack.load(p.chain);
  const l = x.slice(), r = x.slice();
  for (let i = 0; i < l.length; i += 128) {
    const n = Math.min(128, l.length - i);
    rack.process(l.subarray(i, i + n), r.subarray(i, i + n), n);
  }
  for (let i = 0; i < l.length; i++) l[i] = 0.5 * (l[i]! + r[i]!);
  return l;
}

function measure(x: Float32Array) {
  let peak = 0, sum = 0, nan = 0;
  for (const v of x) { if (!Number.isFinite(v)) { nan++; continue; } peak = Math.max(peak, Math.abs(v)); sum += v * v; }
  const rms = Math.sqrt(sum / x.length);
  // Spectrum of the held low note (0.2..1.5 s): centroid and sub (20-100 Hz) against mids (200-2000 Hz).
  const a = Math.round(0.2 * SR), N = 32768;
  const seg = x.subarray(a, a + N);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < seg.length; i++) re[i] = seg[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
  fft(re, im);
  let tot = 0, cen = 0, sub = 1e-20, mid = 1e-20;
  for (let k = 1; k < N / 2; k++) {
    const f = (k * SR) / N, p = re[k]! * re[k]! + im[k]! * im[k]!;
    if (f >= 20) { tot += p; cen += p * f; }
    if (f >= 20 && f < 100) sub += p;
    if (f >= 200 && f < 2000) mid += p;
  }
  const db = (v: number) => (v > 0 ? 20 * Math.log10(v) : -200);
  return { peakDb: +db(peak).toFixed(1), rmsDb: +db(rms).toFixed(1), centroid: Math.round(tot ? cen / tot : 0), subMid: +(10 * Math.log10(sub / mid)).toFixed(1), clip: peak > 1, nan };
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j + len / 2]! * cr - im[i + j + len / 2]! * ci, ai = re[i + j + len / 2]! * ci + im[i + j + len / 2]! * cr;
        re[i + j + len / 2] = re[i + j]! - ar; im[i + j + len / 2] = im[i + j]! - ai;
        re[i + j] = re[i + j]! + ar; im[i + j] = im[i + j]! + ai;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

function wav(path: string, x: Float32Array): void {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i]! * 32767))), 44 + i * 2);
  writeFileSync(path, b);
}

const rows: string[] = ['instrument,preset,family,dry_peak_db,dry_rms_db,peak_db,rms_db,centroid_hz,sub_mid_db,target_centroid_hz,target_sub_mid_db,result'];
const fails: string[] = [];
for (const [inst, list] of Object.entries(BASS_BY_INSTRUMENT)) {
  const render = RENDER[inst];
  if (!render) { console.log(`· ${inst}: Web Audio engine, checked in the browser (check-browser.ts)`); continue; }
  for (const p of list) {
    const dry = render(p.values as Record<string, number>);
    const wet = throughChain(p, dry);
    const d = measure(dry), m = measure(wet);
    const bad = m.nan ? 'NaN' : m.clip ? 'clips' : m.peakDb < -40 ? 'silent' : '';
    if (bad) fails.push(`${inst} / ${p.name}: ${bad}`);
    const t = p.target ? ` | target ${p.target.centroid} Hz, ${p.target.subMid} dB` : '';
    console.log(`${bad ? '✗' : '✓'} ${inst.padEnd(9)} ${p.name.padEnd(22)} peak ${m.peakDb} dB, rms ${m.rmsDb} dB, centroid ${m.centroid} Hz, sub-mid ${m.subMid} dB${p.chain ? ` (dry peak ${d.peakDb}, dry centroid ${d.centroid} Hz, dry sub-mid ${d.subMid} dB)` : ''}${t}`);
    rows.push([inst, JSON.stringify(p.name), p.family, d.peakDb, d.rmsDb, m.peakDb, m.rmsDb, m.centroid, m.subMid, p.target?.centroid ?? '', p.target?.subMid ?? '', bad || 'ok'].join(','));
    if (WAV) wav(join(WAV, `${inst} - ${p.name}.wav`), wet);
  }
}
if (CSV) writeFileSync(CSV, rows.join('\n') + '\n');
console.log(fails.length ? `✗ ${fails.length} failed: ${fails.join('; ')}` : `✓ every offline bass preset sounds and stays under full scale (nobody has listened yet)`);
if (fails.length) process.exit(1);
