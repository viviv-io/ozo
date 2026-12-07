// The one brand spot. The product's name is ozo (ozo.viviv.io, made by viviv), in public and in code (the codename
// was retired on 6 Dec 2026).
// The name, tagline and mission live in ../../brand.json. The logo is F, "Tucked reels" (picked 6 Dec 2026): a Z of
// tape with its two reels tucked into the corners, from the ozo-reel design pass (make_marks.py there regenerates it).
// The mark is mono, white on dark (black on light); ozo's colour comes from Holo's living visuals, never the mark.
// Small is F's 16 px master, the rail's logo the display mark with turning reels, the favicon F's 32 px master on a dark tile, display the open-reel wordmark.
// To change the logo, replace these files (same names) and nothing else changes.
import BRAND from '../../brand.json';

export const NAME = BRAND.name;

export const MARK = {
  /** The small mark (rail, chips): F's 16 px master, white strokes on transparent, for the dark UI. */
  small: new URL('./mark-small.svg', import.meta.url).href,
  /** The display mark (Home's header): the open reel, white on transparent. */
  display: new URL('./mark-display.svg', import.meta.url).href,
  /** The rail's top-left logo: the display mark with its reels turning (the tape runs too). The SVG carries its own
   * animation and stills it under Reduce Motion (prefers-reduced-motion). */
  animated: new URL('./mark-display-idle.svg', import.meta.url).href,
  /** The tab icon: the small mark on its own dark tile, so it reads on any tab bar. */
  favicon: new URL('./favicon.svg', import.meta.url).href,
};
