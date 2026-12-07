// Offline after the first load: registers the service worker (/sw.js, written by vite.studio.ts). Whether it is
// really offline-ready is maia-ui's OfflineBadge's job (StudioHome): it checks every file of /sw-assets.json is cached.
export function registerOffline(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || import.meta.env.DEV) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* not unlocked, or no service workers: online only */ });
}
