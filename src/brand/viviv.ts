// viviv, the maker, as drawn on ozo's stream cards, lockups and badges: direction A "Signal" from viviv.io
// (viviv-site src/brand/directions.tsx; no viviv-brand pick recorded, so what viviv.io ships). The v's are one
// triangle wave, the dots of the i's two amber notes riding it; the wave carries the mirror sheen (ecto, violet, pink,
// violet, ecto), the same from both ends, on the #05050a field. ozo keeps its own mono mark (./index.ts).
// The geometry matches viviv-site exactly; Holo's watermark (holo-arsenal assets/viviv-mark.svg) is the spectrum cut.

export const VIVIV_FIELD = '#05050a';
export const VIVIV_SPECTRUM = { ecto: '#7cf3ff', violet: '#a99bff', pink: '#ff8fd6', amber: '#ffd59a' } as const;
/** The mirror sheen as [offset, colour] stops: ecto at both ends, pink at the centre. */
export const VIVIV_SHEEN: readonly (readonly [number, string])[] = [
  [0, VIVIV_SPECTRUM.ecto], [0.3, VIVIV_SPECTRUM.violet], [0.5, VIVIV_SPECTRUM.pink], [0.7, VIVIV_SPECTRUM.violet], [1, VIVIV_SPECTRUM.ecto],
];

// The wordmark, 80 x 28 units of letters (symmetric about x = 40), with the note dots above; viewBox trimmed to the ink.
const WORD_VIEW = { x: -3, y: -1, w: 86, h: 32 };
const LETTERS = 'M0 4 L8 28 L16 4 M32 4 L40 28 L48 4 M64 4 L72 28 L80 4 M24 12 L24 28 M56 12 L56 28';
/** Width over height of the wordmark, for drawing it at a height. */
export const VIVIV_WORD_ASPECT = WORD_VIEW.w / WORD_VIEW.h;

const stops = () => VIVIV_SHEEN.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('');

/** The Signal wordmark as an SVG document. No ink: the spectrum cut (sheen wave, amber notes). With an ink: one
 *  colour, for spots where the spectrum would fight (a phosphor theme, a light panel). */
export function vivivWordSvg(ink?: string, px = 172): string {
  const { x, y, w, h } = WORD_VIEW;
  const stroke = ink ?? 'url(#vv)', dot = ink ?? VIVIV_SPECTRUM.amber;
  const defs = ink ? '' : `<defs><linearGradient id="vv" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="80" y2="0">${stops()}</linearGradient></defs>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${px}" height="${Math.round((px * h) / w)}">` +
    `<title>viviv</title>${defs}` +
    `<path d="${LETTERS}" fill="none" stroke="${stroke}" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="24" cy="3" r="3.1" fill="${dot}"/><circle cx="56" cy="3" r="3.1" fill="${dot}"/></svg>`;
}

/** The square Signal mark (the favicon and avatar shape), on its field tile unless tile is false. */
export function vivivMarkSvg(px = 64, tile = true): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${px}" height="${px}">` +
    (tile ? `<rect width="48" height="48" rx="11" fill="${VIVIV_FIELD}"/>` : '') +
    `<defs><linearGradient id="vm" gradientUnits="userSpaceOnUse" x1="6" y1="0" x2="42" y2="0">${stops()}</linearGradient></defs>` +
    `<path d="M6 18 L12 37 L18 18 L24 37 L30 18 L36 37 L42 18" fill="none" stroke="url(#vm)" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="18" cy="10" r="3.3" fill="${VIVIV_SPECTRUM.amber}"/><circle cx="30" cy="10" r="3.3" fill="${VIVIV_SPECTRUM.amber}"/></svg>`;
}

/** Light inks (white, ink, phosphor ecto) take the spectrum cut; dark ink (on C's light tape label) takes one colour. */
export function takesSpectrum(ink: string): boolean {
  const h = ink.trim().toLowerCase();
  const m = /^#([0-9a-f]{6}|[0-9a-f]{3})$/.exec(h);
  if (!m) return h !== 'black';
  const x = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.45;
}
