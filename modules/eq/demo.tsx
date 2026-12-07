// beleb's standalone page outside ozo's shell. With the dev server running, open /modules/eq/demo.html.
import 'maia-ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import BelebPage from './BelebPage';

createRoot(document.getElementById('root')!).render(<StrictMode><BelebPage /></StrictMode>);
