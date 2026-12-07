// The bare gonog demo (physical modelling, code name physical), outside ozo's shell. With ozo's dev server running,
// open /modules/synths/physical/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SynthDemo } from '../SynthDemo';
import { PhysicalSynth } from './engine';

const engine = new PhysicalSynth();
engine.loadPreset('Init');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={engine} title="gonog" line="Physical modelling: a plucked string, a bank of struck or bowed modes (bell, bar, glass, plate, tube), or a bowed string and a blown flute. Pick a model, then a preset." />
  </StrictMode>,
);
