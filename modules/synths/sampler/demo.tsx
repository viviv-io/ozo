// The bare lupul (sampler) demo, outside ozo's shell. With ozo's dev server running, open /modules/synths/sampler/demo.html.
// Sounds come from the project's approved Pool through ozo's server (loopback), by id; nothing is bundled.
import 'maia-ui/styles.css';
import { StrictMode, useEffect, useReducer } from 'react';
import { takeBreak } from '../drums/handoff';
import { createRoot } from 'react-dom/client';
import { SynthDemo } from '../SynthDemo';
import { SamplerEngine } from './engine';
import { SamplerPanel } from './SamplerPanel';

const engine = new SamplerEngine();
engine.loadPreset('Init');

function Page() {
  // A kit or "Slice this loop" changes params from outside the controls: remount the controls to show them.
  const [gen, bump] = useReducer((n: number) => n + 1, 0);
  // A break sent from tumut's break builder (?from=tumut): load it, cut at its sixteen eighths, in Slices mode.
  useEffect(() => {
    if (new URLSearchParams(location.search).get('from') !== 'tumut') return;
    void takeBreak().then((h) => {
      if (!h) return;
      engine.addSample(h.id, h.channels, h.rate);
      engine.setSlices(h.id, h.slices);
      engine.setSliceSound(h.id);
      engine.setParam('mode', 2);
      bump();
    });
  }, []);
  return (
    <SynthDemo key={gen} engine={engine} title="lupul"
      line="Plays your approved Pool sounds across the keys: key-tracked or one-shot, zones and a velocity pair, loops with crossfade, reverse, slices. Pick a sound, add it to the keys, then play."
      visual={(v) => <SamplerPanel engine={engine} values={v} onKitParams={bump} />} />
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Page /></StrictMode>);
