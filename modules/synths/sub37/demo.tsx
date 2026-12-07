// The bare wubuw demo, outside ozo's shell. With ozo's dev server running, open /modules/synths/sub37/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Panel } from './Panel';
import { Sub37Synth } from './engine';

const engine = new Sub37Synth();
engine.loadPreset('Init');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Panel engine={engine} />
  </StrictMode>,
);
