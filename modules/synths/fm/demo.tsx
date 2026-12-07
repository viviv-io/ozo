// The bare FM demo, outside ozo's shell. With ozo's dev server running, open /modules/synths/fm/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SynthDemo } from '../SynthDemo';
import { AlgorithmView } from './AlgorithmView';
import { FmSynth } from './engine';

const engine = new FmSynth();
engine.loadPreset('Init');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={engine} title="ziriz" line="FM synth: four sine operators in phase modulation, wired by one of eight algorithms, with feedback on op 4. Each operator has a ratio or fixed frequency, its own envelope, level, velocity and key scale."
      visual={(v) => <AlgorithmView alg={v['fm.alg']!} feedback={v['fm.fb']!} levels={[1, 2, 3, 4].map((n) => v[`op${n}.level`]!)} />} />
  </StrictMode>,
);
