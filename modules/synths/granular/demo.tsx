// The bare dusud demo (granular, code name granular), outside ozo's shell. With ozo's dev server running, open
// /modules/synths/granular/demo.html. Sounds come from the approved Pool through ozo's server (loopback), by id;
// nothing is bundled.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SynthDemo } from '../SynthDemo';
import { GranularEngine } from './engine';
import { GranularPanel } from './GranularPanel';

const engine = new GranularEngine();
engine.loadPreset('Init');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={engine} title="dusud"
      line="Grain clouds from an approved Pool sound, the live input (memory only, never recorded) or another engine. Pick a source, then play: position, scan and freeze move through it; size, density, spray, pitch and window shape the cloud."
      visual={(v) => <GranularPanel engine={engine} values={v} />} />
  </StrictMode>,
);
