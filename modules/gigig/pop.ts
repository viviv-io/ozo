// Registers gigig, the chord watch pop: it names what you play on a MIDI keyboard, big, and guesses the key you're in
// against the engine's. It opens from fetef (⌘K), the pops deck, and by itself when a controller is plugged in
// (autoOpen.ts). Its panel (Gigig.tsx) loads the first time it opens.
import { pops } from '../pops/registry';
import { GIGIG_ID, startAutoOpen } from './autoOpen';

pops.register({
  id: GIGIG_ID,
  title: 'gigig · chord watch',
  line: 'Names the chord you play on your MIDI keyboard and the key you are in, against the engine\'s key',
  keywords: ['chord', 'chords', 'watch', 'key', 'scale', 'midi', 'keyboard', 'controller', 'theory', 'jam', 'what am i playing'],
  defaultSide: 'right',
  load: () => import('./Gigig'),
});
if (typeof window !== 'undefined') startAutoOpen();
