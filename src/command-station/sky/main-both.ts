// starfield sky in the plain browser (command.html): the sky behind the Command center and the events above it
// (layer 'both', which also directs), plus the Look panel.
import '../../../modules/legacy/storage'; // old codename names still work (retired 6 Dec 2026)
import 'maia-ui/styles.css';
import { mountSky } from './mountSky';
import { mountLookPanel } from './panel';

const host = document.createElement('div');
host.id = 'sky';
document.body.prepend(host);
const sky = mountSky(host, { layer: 'both' });
mountLookPanel(sky);
(globalThis as { __sky?: unknown }).__sky = sky; // for checks in the console
