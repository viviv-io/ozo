// Generate's binaural beats: the flow engine already has the layer (flow/engine.ts setBinaural, forked from sterope:
// quiet by design, faded in), but nothing called it. This panel does, with the same controls as dusud · binaural's beat
// layer (BeatControls), plus Follow (the beat follows the music's energy, 2 to 18 Hz). Settings are kept per machine;
// it always opens off.
import { useEffect, useState } from 'react';
import { SectionHead } from 'maia-ui';
import type { Generator } from '../generate/generator';
import { restoreSettings, type BinauralSettings } from './beats';
import { BeatControls } from './BeatControls';
import './binaural.css';

const PREFS = 'ozo.binaural.generate.v1';
const load = (): BinauralSettings => { try { return restoreSettings(JSON.parse(localStorage.getItem(PREFS) ?? 'null')); } catch { return restoreSettings(null); } };

export function GenerateBeats({ gen }: { gen: Generator | null }) {
  const [s, setS] = useState<BinauralSettings>(load);
  useEffect(() => { try { localStorage.setItem(PREFS, JSON.stringify({ ...s, on: false })); } catch { /* private mode */ } }, [s]);
  // The engine starts with the layer off; a new generator gets the current settings.
  useEffect(() => { gen?.flow.setBinaural(s); }, [gen]);
  const change = (next: BinauralSettings) => { setS(next); gen?.flow.setBinaural(next); };
  return (
    <section className="gen-card" aria-label="Binaural beats">
      <SectionHead title="Binaural beats" meta={s.on ? (s.band === 'follow' ? 'following the music' : s.band) : 'off'} />
      <BeatControls value={s} onChange={change} follow name="Binaural beats" />
    </section>
  );
}
