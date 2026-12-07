// Registers the radio pop: the studio radio's controls (play, pause, station, volume) on any page, so the music
// carries on while you move between the synths. The radio itself starts from the studio home's Radio button too.
import { pops } from '../pops/registry';

pops.register({
  id: 'radio',
  glyph: 'radio',
  title: 'ozo fm radio',
  line: 'Background music from ozo fm while you explore',
  keywords: ['radio', 'fm', 'music', 'background', 'play', 'station', 'genre'],
  load: () => import('./RadioPanel'),
});
