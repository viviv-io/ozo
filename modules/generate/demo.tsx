// The isolated Generate demo: just the generator, its credit ticker and Holo on its signal, outside ozo's shell.
// Open http://127.0.0.1:5847/modules/generate/demo.html with `bun run dev` running in ozo.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GenerateView } from './GenerateView';

// The demo exposes its generator as window.generate, for checking it from the browser console.
const expose = (g: unknown) => { (window as unknown as { generate: unknown }).generate = g; };
createRoot(document.getElementById('root')!).render(<StrictMode><GenerateView standalone onGenerator={expose} /></StrictMode>);
