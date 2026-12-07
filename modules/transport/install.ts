// Side-effect import: wrap AudioContext and media elements before anything makes one (src/main.ts imports it first).
import { installTransport } from './browser';
installTransport();
