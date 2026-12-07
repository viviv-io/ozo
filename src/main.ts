// The page's entry: styles, then one React root for the page's life. Kept free of components on purpose.
// shell.tsx exports only components, so React Refresh swaps it (and anything that bubbles up into it: the event bus, the
// router, shared helpers) in place. The audio bus and a Generate session live on globalThis, so they keep playing.
import '../modules/legacy/storage'; // old codename names still work (retired 6 Dec 2026)
import '../modules/transport/install'; // wraps AudioContext and media elements for the global transport: before anything makes one
import 'maia-ui/styles.css';
import './app.css';
import { StrictMode, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from './shell';
import { bootTheme } from './theme';

bootTheme(); // the chosen scheme (viviv dark by default) onto <html>, kept current from Setup → Theme

const G = globalThis as unknown as { __ozoRoot?: Root };
(G.__ozoRoot ??= createRoot(document.getElementById('root')!)).render(createElement(StrictMode, null, createElement(App)));
