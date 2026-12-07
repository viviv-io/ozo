// Offline CPU bench and harshness readout for ozo fm (not shipped): renders a minute in several corners of the genre
// map through the same cores the page runs (pipip, two wubuw voices, tumut) and the page's bus filters, then prints
// the share of one CPU core the audio took and the 8-14 kHz / above-8 kHz levels under the 200 Hz-2 kHz band.
// Run: bun modules/ozo-fm/tools/bench.ts [seconds]
import { GENRES } from '../genres';
import { bands, renderFm } from '../offline';

const seconds = Number(process.argv[2] ?? 60);
for (const label of ['chiptune', 'acid lines', 'house / deep house', 'jungle', 'techno', 'ambient / drone', 'lo-fi']) {
  const g = GENRES.find((x) => x.label.startsWith(label));
  if (!g) continue;
  const r = renderFm(seconds, { x: g.x, y: g.y }, { sr: 48000 });
  const b = bands(r.mix, r.sr);
  console.log(`${g.label.padEnd(30)} cpu ${((r.renderMs / 1000 / seconds) * 100).toFixed(1)}% of a core · 8-14k ${b.hiUnderMid.toFixed(1)} dB under mid · >8k ${b.above8kUnderMid.toFixed(1)} dB under · peak ${b.peak.toFixed(2)}`);
}
