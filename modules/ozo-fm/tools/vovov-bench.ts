// `bun modules/ozo-fm/tools/vovov-bench.ts [seconds]`: vovov's fm layer measured outside the browser, per genre
// corner: what it plays (role, style), its render load (the worklet's VoxSynth, ms of CPU per second of audio on
// one core), the most voices at once, and the harsh band (8-14 kHz and above 8 kHz under 200 Hz-2 kHz) for vovov
// alone and in the mix, with and without its bus filters. Script, no model.
import { GENRES } from '../genres';
import { bands, renderFm } from '../offline';
import { renderVox } from '../vovov-offline';

const secs = Number(process.argv[2] ?? 30), sr = 32000;
const ids = ['future-bass', 'melodic-dubstep', 'hyperpop', 'future-garage', 'uk-garage-2-step', 'trance', 'psytrance', 'ambient-drone', 'footwork'];
const rows: Record<string, unknown>[] = [];
for (const id of ids) {
  const g = GENRES.find((x) => x.id === id)!;
  const r = renderFm(secs, { x: g.x, y: g.y }, { sr, seed: 7 });
  const v = renderVox(r.phrases, 7, secs, sr, { boost: 3 });
  const raw = renderVox(r.phrases, 7, secs, sr, { boost: 3, filters: false });
  const both = new Float32Array(r.mix.length);
  for (let i = 0; i < both.length; i++) both[i] = r.mix[i]! + v.mix[i]!;
  const a = bands(v.mix, sr), m = bands(both, sr), u = bands(raw.mix, sr);
  const uses = [...new Set(v.parts.filter(Boolean).map((p) => `${p!.role}:${p!.style}`))];
  const row = { id, uses, phrasesWithVox: `${v.parts.filter(Boolean).length}/${v.parts.length}`, loadPct: Math.round((v.renderMs / 1000 / secs) * 1000) / 10, mostVoices: v.mostVoices,
    aloneHi: +a.hiUnderMid.toFixed(1), aloneAbove8k: +a.above8kUnderMid.toFixed(1), unfilteredHi: +u.hiUnderMid.toFixed(1), mixHi: +m.hiUnderMid.toFixed(1), mixAbove8k: +m.above8kUnderMid.toFixed(1), peak: +m.peak.toFixed(2) };
  rows.push(row);
  console.log(JSON.stringify(row));
}
