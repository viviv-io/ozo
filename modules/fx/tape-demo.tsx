// The standalone yoyoy and dilid page. With the dev server running, open /modules/fx/tape-demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TapeDemo } from './TapeDemo';

createRoot(document.getElementById('root')!).render(<StrictMode><TapeDemo /></StrictMode>);
