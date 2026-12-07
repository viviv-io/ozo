// starfield sky for the native shell: sky.html mounts layer 'sky' (the background), sky-events.html layer 'events'
// (the transparent overlay, which directs). The page's <html data-layer="…"> picks which.
import { mountSky, type Layer } from './mountSky';

const layer = (document.documentElement.dataset.layer === 'events' ? 'events' : 'sky') satisfies Layer;
const sky = mountSky(document.getElementById('sky')!, { layer });
(globalThis as { __sky?: unknown }).__sky = sky;
