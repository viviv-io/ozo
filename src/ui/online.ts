// Whether this machine is online right now (the full build only; offline and no-agent builds never use the internet).
import { useSyncExternalStore } from 'react';

const sub = (f: () => void) => { addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f); }; };
export const useOnline = () => useSyncExternalStore(sub, () => navigator.onLine);
export const OFFLINE_NOTE = 'Unavailable offline';
