// Registers kekek, the jam keyboard pop: it opens from fetef (⌘K) and the pops deck on any page of ozo and the shared
// studio. Its code (Kekek.tsx, wawaw, balab) loads the first time it opens.
import { pops } from '../pops/registry';

export const KEKEK_ID = 'kekek';
pops.register({
  id: KEKEK_ID,
  glyph: 'keys',
  defaultSide: 'bottom',
  dockOnOpen: 'bottom',
  title: 'kekek · jam keys',
  line: 'A small keyboard that shows the scale ozo fm is playing and names what you hold',
  keywords: ['keys', 'keyboard', 'piano', 'midi', 'jam', 'scale', 'chord', 'radio', 'fm'],
  load: () => import('./Kekek'),
});
