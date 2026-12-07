// The bare rinir demo (resonator, code name resonator), outside ozo's shell. With ozo's dev server running, open
// /modules/synths/resonator/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { EngineCredit } from '../../credits/EngineCredit';
import { SynthDemo } from '../SynthDemo';
import { ResonatorSynth } from './engine';

const engine = new ResonatorSynth();
engine.loadPreset('Init');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={engine} title="rinir" line="Resonator: modal bars, plucked and sympathetic strings and an FM voice, struck round-robin across up to four voices. Each key strums the next voice; notes ring out on their own." />
    <EngineCredit engine="rinir" className="synth-demo-credit" />
  </StrictMode>,
);
