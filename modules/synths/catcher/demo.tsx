// The bare nemen demo (sample anything, code name catcher), outside ozo's shell. With ozo's dev server running, open
// /modules/synths/catcher/demo.html. Nothing is captured until you press Listen, Share or drop a file; captures stay in
// this page's memory.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SynthDemo } from '../SynthDemo';
import { CatcherEngine } from './engine';
import { CatcherPanel } from './CatcherPanel';

// One engine across hot updates (its AudioContext and any open input stay put).
const G = globalThis as { __nemenDemo?: CatcherEngine };
const engine = (G.__nemenDemo ??= new CatcherEngine());
engine.loadPreset('Dusty Keys');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SynthDemo engine={engine} title="nemen"
      line="Sample anything, experimental: grab the mic, a tab, the system sound, an ozo sound, a file or a video, catch the last seconds, and play it at once as a one-shot, across the keys, as slices or frozen grains, through a lofi chain."
      visual={(v) => <CatcherPanel engine={engine} values={v} />} />
  </StrictMode>,
);
