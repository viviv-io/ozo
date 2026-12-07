// folof's entry in the shared pop registry (modules/pops): the folof look pop, any preset playing in a small window
// (Chrome voxel garden by default). Code loads on open; it draws nothing unless the Experimental switch is on.
import { pops } from '../pops/registry';

pops.register({
  id: 'folof',
  title: 'folof look',
  line: 'A folof shader in a small window, reacting to what ozo plays: chrome voxels, prism, foil, sacred forms',
  keywords: ['folof', 'shader', 'shaders', 'look', 'visuals', 'voxel', 'chrome', 'vines', 'background'],
  glyph: 'holo',
  defaultSide: 'right',
  load: () => import('./FolofPop'),
});
