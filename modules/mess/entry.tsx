// punup on its own page, outside ozo's shell (PunupDemo.tsx). With the dev server running, open /modules/mess/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Demo } from './PunupDemo';

createRoot(document.getElementById('root')!).render(<StrictMode><Demo /></StrictMode>);
