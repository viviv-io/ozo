// ozo fm's stream mode (the owner, 7 Dec 2026): when fm is the source of a stream (a headless browser or a capture renders
// it for Twitch), the page shows the visual and its overlays only: no bar, drawer, kekek, pause pill, comfort corner,
// cursor or hover states, no UI animation, and it starts playing by itself. One explicit flag, `?stream=1`, only on
// this machine (loopback), and only on the dev server: main.tsx reads it behind __OZO_DEV__, so the public build has
// no stream mode at all and a visitor can never land in it (a shared link with the flag opens the normal player).
// Options ride along: theme (A-F), lockup (L1-L4), look (a Holo look id), hide (overlay pieces, overlayPick.ts) and
// vol (0..1, default 0.8; 0 for a silent check). Nothing is saved. Pure (tested).
import { LOCKS, THEMES, type LockId, type ThemeId } from '../broadcast/layout';
import { parseHide, type OverlayPiece } from '../broadcast/overlayPick';

export interface StreamOpts { theme: ThemeId | null; lockup: LockId | null; look: string | null; hide: OverlayPiece[]; volume: number }

/** Hosts that are this machine. Anything else (ozo-fm.pages.dev, a custom domain, a tailnet name) is public. */
export const isLoopback = (hostname: string) => ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(hostname.toLowerCase());

/** Stream mode's options from the address, or null for the normal page (no flag, or not on this machine). */
export function streamMode(search: string, hostname: string): StreamOpts | null {
  const q = new URLSearchParams(search);
  if (q.get('stream') !== '1' || !isLoopback(hostname)) return null;
  const t = q.get('theme')?.toUpperCase() ?? '', l = q.get('lockup')?.toUpperCase() ?? '';
  const lk = q.get('look');
  const v = Number(q.get('vol') ?? '0.8');
  return {
    theme: THEMES.find((x) => x.id === t)?.id ?? null,
    lockup: LOCKS.find((x) => x.id === l)?.id ?? null,
    look: lk && /^[a-z0-9-]{1,48}$/.test(lk) ? lk : null,
    hide: parseHide(q.get('hide')),
    volume: Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8,
  };
}
