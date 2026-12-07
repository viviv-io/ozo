// The bare kerek / tikit / nobon demo, outside ozo's shell. With the dev server running, open /modules/fx/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { FxDemo } from './FxDemo';

createRoot(document.getElementById('root')!).render(<StrictMode><FxDemo /></StrictMode>);
