// The isolated Keys demo: just the piano, MIDI in, live chord and key, and the progression strip, outside ozo's shell.
// Open http://127.0.0.1:5847/modules/keys/demo.html with `bun run dev` (or `bun --bun vite`) running in ozo.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { KeysView } from './KeysView';

createRoot(document.getElementById('root')!).render(<StrictMode><KeysView standalone /></StrictMode>);
