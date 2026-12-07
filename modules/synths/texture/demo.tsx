// The bare sasas (texture) demo, outside ozo's shell. With ozo's dev server running, open /modules/synths/texture/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SynthDemo } from '../SynthDemo';
import { TextureEngine } from './engine';
import { TextureBar } from './TextureBar';

const engine = new TextureEngine();
engine.loadPreset('Init');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={engine} title="sasas" line="Layered noise (white, pink, brown, velvet, crackle) and seven generators: wind, rain, vinyl, room tone, tape hiss, sub drone and mains hum, with slow random drift and stereo width. Start the bed, then shape it; keys add pitched noise."
      visual={() => <TextureBar engine={engine} />} />
  </StrictMode>,
);
