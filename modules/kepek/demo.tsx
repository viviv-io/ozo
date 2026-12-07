// welew (code name kepek) on its own page, outside ozo's shell: with ozo's dev server running, open
// /modules/kepek/demo.html. The page mounts capture through KepekPage (useCapture + CaptureBar).
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import KepekPage from './KepekPage';

createRoot(document.getElementById('root')!).render(<StrictMode><KepekPage /></StrictMode>);
