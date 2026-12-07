// The shared studio's entry: the server guard and the offline cache first, then ozo's own page (src/main.ts) as is.
import '../legacy/storage'; // old codename names still work (retired 6 Dec 2026)
import './guard';
import './studio.css';
import { registerOffline } from './offline';
import '../../src/main';

// The island build ships inside the app (no service worker; everything is already on the device).
if (!__OZO_ISLAND__) registerOffline();
