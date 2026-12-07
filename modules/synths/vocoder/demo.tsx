// The bare robor (vocoder) demo, outside ozo's shell. With ozo's dev server running, open /modules/synths/vocoder/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SynthDemo } from '../SynthDemo';
import { VocoderEngine } from './engine';
import { VocoderBar } from './VocoderBar';

const engine = new VocoderEngine();
engine.loadPreset('Init');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={engine} title="robor" line="A 16 to 32 band vocoder. vovov sings your keys and its vowels shape the carrier: a saw, pulse or noise chord, pipip's pulse, or another engine. The mic (live only, never recorded) or a Pool sound can talk instead."
      visual={(v) => <VocoderBar engine={engine} values={v} />} />
  </StrictMode>,
);
