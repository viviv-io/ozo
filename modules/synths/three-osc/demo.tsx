// The bare 3-Osc demo, outside ozo's shell. With ozo's dev server running, open /modules/synths/three-osc/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SynthDemo } from '../SynthDemo';
import { ThreeOscSynth } from './engine';

const engine = new ThreeOscSynth();
engine.loadPreset('Init');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={engine} title="3-Osc" line="Three oscillators into a resonant low-pass, with amp and filter envelopes. Play the keys, your computer keyboard or a MIDI controller." />
  </StrictMode>,
);
