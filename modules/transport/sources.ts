// What the transport knows by name: the radio (it is paused and resumed as one thing, not as a bare context) and the
// Panic hooks that release held voices. Everything else (engines, pops, scenes, playground nodes, demo loops, folof's
// music feed) obeys through its AudioContext gate or its media element (browser.ts), with no per-source code.
import { radio } from '../radio/radio';
import { transport } from './browser';

const G = globalThis as unknown as { __ozoTransportSources?: boolean; __ozoInstruments?: Map<string, Promise<{ allOff?: () => void }>> };

export function registerTransportSources(): void {
  if (G.__ozoTransportSources) return;
  G.__ozoTransportSources = true;
  const tr = transport();
  tr.addSource({
    id: 'radio', label: 'radio',
    playing: () => { const s = radio.get(); return s.on && !s.paused && radio.context()?.state === 'running'; },
    pause: () => radio.pause(),
    resume: () => radio.play(),
    panic: () => radio.stop(),
    end: () => radio.stop(),
    meta: () => { const st = radio.get(); const l = radio.stations().find((x) => x.id === st.station)?.label ?? 'ozo fm'; return { name: l, kind: 'radio station', where: 'Radio pop', pop: 'radio' }; },
    owns: () => radio.context(),
  });
  // Panic releases held voices: every Instruments engine, and the jam keyboard's notes.
  tr.onPanic('instruments', () => { for (const p of G.__ozoInstruments?.values() ?? []) void p.then((e) => e.allOff?.(), () => {}); });
  tr.onPanic('jam', () => { void import('../kekek/jamSound').then((m) => m.jamAllOff(), () => {}); });
}
