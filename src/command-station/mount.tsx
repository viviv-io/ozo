// Mounts starfield into an element. Kept apart from main.ts so tests can import it without a page.
import { StrictMode, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { StationApp } from './StationApp';

const G = globalThis as unknown as { __stationRoot?: Root };
export function mountCommandStation(el: HTMLElement): Root {
  document.title = 'starfield';
  if (!location.hash.startsWith('#/command')) history.replaceState(history.state, '', '#/command');
  const root = (G.__stationRoot ??= createRoot(el));
  root.render(createElement(StrictMode, null, createElement(StationApp)));
  return root;
}
