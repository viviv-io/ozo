// The bare polop demo (macro oscillator, code name macro-osc), outside ozo's shell. With ozo's dev server running,
// open /modules/synths/macro-osc/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { EngineCredit } from '../../credits/EngineCredit';
import { SynthDemo } from '../SynthDemo';
import { MacroOscSynth } from './engine';

const engine = new MacroOscSynth();
engine.loadPreset('Init');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={engine} title="polop" line="Macro oscillator: 24 models (analog, FM, wavetable, chords, speech, strings, drums and more) behind harmonics, timbre and morph, through a low-pass gate. Pick a model, then a preset." />
    <EngineCredit engine="polop" className="synth-demo-credit" />
  </StrictMode>,
);
