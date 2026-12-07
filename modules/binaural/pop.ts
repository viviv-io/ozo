// dusud · binaural's entry in the shared pop registry (modules/pops): opens from fetef and any page. Code loads on open.
import { pops } from '../pops/registry';

pops.register({
  id: 'dusud-binaural',
  title: 'dusud · binaural',
  line: 'Granular cloud placed in binaural 3D around your head, with an optional binaural-beat layer',
  keywords: ['dusud', 'granular', 'grains', 'binaural', 'hrtf', '3d', '4d', 'beats', 'headphones', 'spatial', 'orbit'],
  defaultSide: 'right',
  load: () => import('./BinauralPop'),
});
