// The isolated Create demo, outside ozo's shell.
// Open http://127.0.0.1:5847/modules/create/demo.html with `bun run dev` running in ozo (your library needs the
// ozo server; without it the page plays its built-in sounds only).
import { CaptureMount } from '../capture/Mount';
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CreateView } from './CreateView';

// The demo exposes its player as window.create, for checking it from the browser console.
const expose = (p: unknown) => { (window as unknown as { create: unknown }).create = p; };
const player = () => (window as unknown as { create?: { analyser: AnalyserNode | null } | null }).create?.analyser;
createRoot(document.getElementById('root')!).render(<StrictMode><CreateView standalone onPlayer={expose} /><CaptureMount tool="create" name="Create" nodes={player} /></StrictMode>);
