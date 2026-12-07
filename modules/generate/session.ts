// One Generate session per page, kept on globalThis so a code reload (Vite hot update, a re-render, React's double
// effects) never rebuilds the audio graph or cuts the music. Leaving the browser page stops it and closes the log.

import { Generator } from './generator';
import type { GenIndex } from './genindex';
import { generateContext, mountGenerate } from '../bus/mount';
import { offerGenerator } from './playable';

interface Session { gen: Generator | null; index: GenIndex | null; hooked: boolean }
const KEY = '__ozoGenerateSession';

export function session(): Session {
  const g = globalThis as unknown as Record<string, Session | undefined>;
  return (g[KEY] ??= { gen: null, index: null, hooked: false });
}

/** The page's generator: made once, reused across reloads of this code. */
export function generatorFor(index: GenIndex): Generator {
  const s = session();
  s.index ??= index;
  // With the bus flag on (modules/bus) it plays into the routing core's `generate` channel instead of the speakers.
  if (!s.gen) { const context = generateContext(); s.gen = context ? mountGenerate(new Generator({ index: s.index, context })) : new Generator({ index: s.index }); }
  offerGenerator(s.gen); // the ozo logo's powers can play with it (modules/bus/playable)
  if (!s.hooked && typeof addEventListener === 'function') {
    s.hooked = true;
    // Leaving the page ends the session in the log (keepalive fetch).
    addEventListener('pagehide', () => { const g = session().gen; if (g?.flow.isPlaying) g.stop(); else void g?.log.flush(); });
  }
  return s.gen;
}

// A code change that Vite cannot hot-swap reloads the whole page, which would cut the music: end the session cleanly
// in the log first. Hot-swappable changes (the view, the steering) keep playing.
if (import.meta.hot) import.meta.hot.on('vite:beforeFullReload', () => { const g = session().gen; if (g?.flow.isPlaying) g.stop(); });
