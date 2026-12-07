// Which build this is. The three constants are replaced at build time (vite.config.ts), so code behind a false one is
// dropped from the bundle. Full: everything. Offline: no internet (local models allowed). No-agent: no AI, no internet.
// Where removal matters (routes, whole panels), test the globals themselves (`if (__OZO_AI__)`), which the bundler folds.
declare global {
  const __OZO_FLAVOUR__: 'full' | 'offline' | 'no-agent';
  const __OZO_NET__: boolean;
  const __OZO_AI__: boolean;
  /** The dev server only (`bun run dev`); false in every built flavour. */
  const __OZO_DEV__: boolean;
  /** The station build (OZO_STATION=1, `bun run station`): Broadcast and its dashboard. False in public flavours. */
  const __OZO_STATION__: boolean;
  /** The shared studio build (OZO_FLAVOUR=studio, modules/ozo-studio): the browser-only studio for friends behind the
   *  PIN gate. Anything that needs the owner's server or is private is left out. False everywhere else. */
  const __OZO_SHARED__: boolean;
  /** The deserted-island build (OZO_FLAVOUR=island): the shared studio's pages plus the ones that need no server,
   *  bundled inside the native app (apps/ozo-app, Island.xcconfig) and served from it, with no network at all. When
   *  true, __OZO_SHARED__ is true too. False everywhere else. */
  const __OZO_ISLAND__: boolean;
}
import './sharedFlag';

export const FLAVOUR = __OZO_FLAVOUR__;
/** The internet may be used (full only). */
export const NET = __OZO_NET__;
/** Any AI, local or remote (not in no-agent). */
export const AI = __OZO_AI__;
/** The dev build: dev-only pages such as Progress. */
export const DEV = __OZO_DEV__;
/** The shared studio build (modules/ozo-studio). */
export const SHARED = __OZO_SHARED__;
/** The deserted-island build (inside the native app, no network). */
export const ISLAND = __OZO_ISLAND__;
export const FLAVOUR_LABEL = __OZO_ISLAND__ ? 'Island' : { full: 'Full', offline: 'Offline', 'no-agent': 'No AI' }[__OZO_FLAVOUR__];
