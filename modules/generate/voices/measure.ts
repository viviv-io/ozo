// How hard each voice works the CPU: render a few seconds of a part offline (OfflineAudioContext, as fast as the
// machine can) and divide the time it took by the audio's length. 1% means a part costs 1% of one core in real time.
// The Generate base mix is measured the same way for comparison. Browser only.
import { CAPS, partCap } from './caps';
import type { HostEngine } from './host';
import { PartPlayer } from './schedule';
import type { CapMode, EngineId, PartId } from './types';
import { voicesFor } from './voiceMap';

export interface MeasureRow { label: string; part: PartId; engine: EngineId; preset: string; notes: number; seconds: number; wallMs: number; loadPct: number }

const SR = 48000;

/** One part on one engine: chords or a line on a 140 BPM grid, at the cap's voice count. */
async function one(part: PartId, engine: Exclude<EngineId, 'builtin'>, preset: string, mode: CapMode, seconds: number): Promise<MeasureRow> {
  const { factory } = await import('./engines');
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.round(SR * seconds), sampleRate: SR });
  const cap = partCap(mode, part, engine);
  const out = ctx.createGain();
  out.connect(ctx.destination);
  const eng: HostEngine = factory.engine(engine, ctx, out, { voices: cap + 2, part });
  await eng.ready;
  eng.setStack?.(CAPS[mode].voxStack);
  eng.setPreset(preset);
  const beat = 60 / 140;
  const p = new PartPlayer(eng, cap);
  let notes = 0;
  if (part === 'vocal') {
    eng.setMode?.('pattern');
    eng.setTempo?.(140);
    for (let t = 0; t < seconds; t += beat * 16) { p.hold(57, 0.8, t); notes++; }
  } else if (part === 'pad') {
    for (let t = 0; t < seconds; t += beat * 4) for (const n of [59, 62, 66, 69].slice(0, cap)) { p.play(n, 0.8, t, beat * 4); notes++; }
  } else if (part === 'bass') {
    for (let t = 0; t < seconds; t += beat) { p.hold(35 + (notes % 2) * 7, 0.9, t); notes++; }
  } else {
    for (let t = 0; t < seconds; t += beat / 4) { p.play(71 + [0, 3, 7, 10][notes % 4]!, 0.7, t, beat / 4 * 0.8); notes++; }
  }
  p.pump(seconds + 1);
  eng.pump?.(seconds + 1);
  // Worklet messages (vovov's notes) arrive asynchronously: let them land before the render races ahead.
  await new Promise((r) => setTimeout(r, 300));
  const t0 = performance.now();
  await ctx.startRendering();
  const wallMs = performance.now() - t0;
  eng.dispose();
  return { label: `${part}: ${engine} ${preset}`, part, engine, preset, notes, seconds, wallMs: Math.round(wallMs), loadPct: Math.round((wallMs / 1000 / seconds) * 1000) / 10 };
}

/** Every part of a genre's voice map (all ours), one by one, under the given caps. */
export async function measureGenre(genre: string | null, mode: CapMode = 'stream', seconds = 6): Promise<MeasureRow[]> {
  const map = voicesFor(genre);
  const rows: MeasureRow[] = [];
  for (const part of ['bass', 'pad', 'lead', 'vocal', 'chip'] as PartId[]) {
    const s = map[part];
    if (s.engine === 'builtin') continue;
    rows.push(await one(part, s.engine, s.preset, mode, seconds));
  }
  return rows;
}

/** The heavy cases: vovov choirs at studio and stream caps, a full wavetable pad, pipip arps. */
export async function measureHeavy(seconds = 6): Promise<MeasureRow[]> {
  const rows: MeasureRow[] = [];
  rows.push(await one('pad', 'vox', 'choir_pad_dark_ooh', 'studio', seconds));
  rows.push(await one('pad', 'vox', 'choir_pad_dark_ooh', 'stream', seconds));
  rows.push(await one('vocal', 'vox', 'ambient_slow_vowel_bloom', 'studio', seconds));
  rows.push(await one('vocal', 'vox', 'ambient_slow_vowel_bloom', 'stream', seconds));
  rows.push(await one('pad', 'wavetable', 'Thin Pulse Pad', 'studio', seconds));
  rows.push(await one('pad', 'three-osc', 'Slow Glass Pad', 'studio', seconds));
  rows.push(await one('chip', 'chip', 'NES pulse 12 arp', 'stream', seconds));
  return rows.map((r, i) => ({ ...r, label: `${r.label} (${['studio', 'stream', 'studio', 'stream', 'studio', 'studio', 'stream'][i]})` }));
}
