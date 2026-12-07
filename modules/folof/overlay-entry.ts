// The entry of folof-overlay.html (the stream overlay page).
import { mountOverlay } from './overlay';

const c = document.getElementById('folof-overlay');
if (c instanceof HTMLCanvasElement) void mountOverlay(c);
