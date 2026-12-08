// Engine icon SVGs as strings, from the glyph data in ./engines.ts. Pure (no files, no DOM), so the build script
// (./build.ts, writes ./svg/*.svg) and the app (EngineIcon, as data URIs) draw exactly the same icons.
// Treatments (picked 6 Dec 2026, design pass engine-icons): A foil sticker, B glass prism, C projected hologram (the
// default), D wireframe light. Each has a full icon (32 px and up), a 16 px cut (no detail, heavier stroke, no motion)
// and one flat mono glyph (currentColor) for the rail and menus.
import { ENGINES, TREATMENTS, type Engine, type Part, type TreatmentId } from './engines';
import { VIVIV_SPECTRUM } from 'maia-ui';

const { ecto: ECTO, violet: VIOLET, pink: PINK, amber: AMBER } = VIVIV_SPECTRUM;
const GROUND = '#0b0a12';

const attrs = (a: Record<string, string | number>) => Object.entries(a).map(([k, v]) => `${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}="${v}"`).join(' ');

/** The glyph's parts, painted with `stroke` and `fill` paints; `small` drops detail. */
function glyph(e: Engine, paint: { stroke: string; fill: string; width: number }, small = false, extra = ''): string {
  return e.parts
    .filter((p) => !(small && p.detail))
    .map((p: Part) => {
      const op = p.dim != null ? ` opacity="${small ? Math.max(p.dim, 0.7) : p.dim}"` : '';
      const look = p.fill ? `fill="${paint.fill}" stroke="none"` : `fill="none" stroke="${paint.stroke}" stroke-width="${paint.width}"`;
      return `<${p.el} ${attrs(p.a)} ${look}${op}${extra}/>`;
    })
    .join('');
}

const head = (title: string, body: string, style = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48" role="img" aria-label="${title}">` +
  `<title>${title}</title>${style ? `<style>${style}</style>` : ''}${body}</svg>\n`;

const caps = 'stroke-linecap="round" stroke-linejoin="round"';
const still = '@media (prefers-reduced-motion: reduce){.m{animation:none!important}.g{opacity:0!important}}';
const plate = (fill: string, stroke: string, sw = 1) => `<rect x="2.5" y="2.5" width="43" height="43" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;

/** Gradients and patterns for one icon. Ids carry the engine and treatment so icons can be inlined side by side. */
function foil(id: string, angle = 35) {
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="4" y1="44" x2="44" y2="4" gradientTransform="rotate(${angle - 45} 24 24)">` +
    `<stop offset="0" stop-color="${ECTO}"/><stop offset=".34" stop-color="${VIOLET}"/><stop offset=".66" stop-color="${PINK}"/><stop offset="1" stop-color="${AMBER}"/></linearGradient>`;
}

function full(e: Engine, t: TreatmentId): string {
  const k = `${e.name}-${t}`;
  const title = `${e.name} (${TREATMENTS.find((x) => x.id === t)!.name})`;
  if (t === 'A') {
    // Foil sticker: dark die-cut plate, foil glyph, diffraction grating, a sweeping light band.
    const defs = `<defs>${foil(`${k}-f`)}${foil(`${k}-e`, 120)}` +
      `<pattern id="${k}-g" width="2" height="2" patternUnits="userSpaceOnUse" patternTransform="rotate(-38)"><rect width="1" height="2" fill="${ECTO}" opacity=".07"/></pattern>` +
      `<linearGradient id="${k}-s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${ECTO}" stop-opacity="0"/><stop offset=".5" stop-color="#e6fdff" stop-opacity=".38"/><stop offset="1" stop-color="${PINK}" stop-opacity="0"/></linearGradient>` +
      `<clipPath id="${k}-c"><rect x="2.5" y="2.5" width="43" height="43" rx="12"/></clipPath></defs>`;
    const body = defs + plate(GROUND, `url(#${k}-e)`, 1.2) +
      `<rect x="2.5" y="2.5" width="43" height="43" rx="12" fill="url(#${k}-g)"/>` +
      `<g ${caps}>${glyph(e, { stroke: `url(#${k}-f)`, fill: `url(#${k}-f)`, width: 2 })}</g>` +
      `<g clip-path="url(#${k}-c)" style="mix-blend-mode:screen"><rect class="m sh" x="-14" y="-10" width="12" height="70" fill="url(#${k}-s)" transform="rotate(20 24 24)"/></g>`;
    return head(title, body, `.sh{animation:sh 5.5s ease-in-out infinite}@keyframes sh{0%,12%{transform:translateX(0)}70%,100%{transform:translateX(68px)}}${still}@media (prefers-reduced-motion: reduce){.sh{transform:translateX(30px);opacity:.6}}`);
  }
  if (t === 'B') {
    // Glass prism: two stacked translucent planes, the glyph split into prism fringes, a drifting sheen.
    const defs = `<defs>${foil(`${k}-f`, 60)}` +
      `<linearGradient id="${k}-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${ECTO}" stop-opacity=".16"/><stop offset=".5" stop-color="${VIOLET}" stop-opacity=".07"/><stop offset="1" stop-color="${PINK}" stop-opacity=".14"/></linearGradient>` +
      `<linearGradient id="${k}-s" x1="0" y1="0" x2="1" y2="1"><stop offset=".3" stop-color="${ECTO}" stop-opacity="0"/><stop offset=".48" stop-color="#dffbff" stop-opacity=".22"/><stop offset=".56" stop-color="${AMBER}" stop-opacity=".1"/><stop offset=".7" stop-color="${PINK}" stop-opacity="0"/></linearGradient>` +
      `<clipPath id="${k}-c"><rect x="2.5" y="2.5" width="43" height="43" rx="12"/></clipPath></defs>`;
    const body = defs +
      plate(GROUND, 'none', 0) +
      `<rect x="7" y="7" width="38.5" height="38.5" rx="10" fill="${VIOLET}" fill-opacity=".08" stroke="${VIOLET}" stroke-opacity=".28" stroke-width=".8"/>` +
      `<rect x="2.5" y="2.5" width="43" height="43" rx="12" fill="url(#${k}-p)" stroke="url(#${k}-f)" stroke-opacity=".55" stroke-width="1"/>` +
      `<path d="M8 3.5 H34" stroke="#dffbff" stroke-opacity=".35" stroke-width=".8" stroke-linecap="round"/>` +
      `<g ${caps} style="mix-blend-mode:screen">` +
      `<g transform="translate(-.9 -.5)" opacity=".75">${glyph(e, { stroke: ECTO, fill: ECTO, width: 2 })}</g>` +
      `<g transform="translate(.9 .6)" opacity=".7">${glyph(e, { stroke: PINK, fill: PINK, width: 2 })}</g>` +
      `<g>${glyph(e, { stroke: `url(#${k}-f)`, fill: `url(#${k}-f)`, width: 1.6 })}</g></g>` +
      `<g clip-path="url(#${k}-c)"><rect class="m dr" x="-24" y="-24" width="96" height="96" fill="url(#${k}-s)"/></g>`;
    return head(title, body, `.dr{animation:dr 9s ease-in-out infinite alternate}@keyframes dr{from{transform:translate(-14px,-14px)}to{transform:translate(14px,14px)}}${still}`);
  }
  if (t === 'C') {
    // Projected hologram: emitter, light cone, ecto→violet glyph with glow, rolling scanlines, a glitch slice.
    const defs = `<defs>` +
      `<linearGradient id="${k}-f" gradientUnits="userSpaceOnUse" x1="0" y1="42" x2="0" y2="6"><stop offset="0" stop-color="${ECTO}"/><stop offset=".7" stop-color="${VIOLET}"/><stop offset="1" stop-color="${PINK}"/></linearGradient>` +
      `<linearGradient id="${k}-b" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${ECTO}" stop-opacity=".22"/><stop offset="1" stop-color="${ECTO}" stop-opacity="0"/></linearGradient>` +
      `<pattern id="${k}-l" width="48" height="2.4" patternUnits="userSpaceOnUse"><rect width="48" height="1" fill="${GROUND}" opacity=".55"/></pattern>` +
      `<filter id="${k}-w" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.1" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>` +
      `<clipPath id="${k}-c"><rect x="2.5" y="2.5" width="43" height="43" rx="12"/></clipPath>` +
      `<clipPath id="${k}-k"><rect x="0" y="21" width="48" height="3.2"/></clipPath></defs>`;
    const g = (paint: string) => glyph(e, { stroke: paint, fill: paint, width: 2 });
    const body = defs + plate('#07080e', ECTO, 0.6).replace('stroke-width', 'stroke-opacity=".3" stroke-width') +
      `<g clip-path="url(#${k}-c)">` +
      `<path d="M12 44 L4 2 H44 L36 44 Z" fill="url(#${k}-b)"/>` +
      `<g ${caps} filter="url(#${k}-w)" class="m fl">${g(`url(#${k}-f)`)}</g>` +
      `<rect class="m sc" x="0" y="-4" width="48" height="56" fill="url(#${k}-l)"/>` +
      `<g class="m g gl" ${caps} clip-path="url(#${k}-k)" transform="translate(2.2 0)" opacity=".85">${g(PINK)}</g>` +
      `<ellipse cx="24" cy="44" rx="13" ry="2.6" fill="none" stroke="${ECTO}" stroke-width="1" opacity=".8"/></g>`;
    return head(title, body, `.sc{animation:sc 1.6s linear infinite}@keyframes sc{to{transform:translateY(2.4px)}}` +
      `.gl{animation:gl 4.2s steps(1) infinite}@keyframes gl{0%,86%{opacity:0}87%{opacity:.85;transform:translate(2.2px,0)}90%{opacity:.85;transform:translate(-1.6px,3px)}93%,100%{opacity:0}}` +
      `.fl{animation:fl 4.2s steps(1) infinite}@keyframes fl{0%,86%,93%,100%{opacity:1}88%{opacity:.7}91%{opacity:.9}}${still}`);
  }
  // D, wireframe light: dark frame, perspective grid floor, glyph as a bright core in a spectrum glow.
  const defs = `<defs>${foil(`${k}-f`, 20)}` +
    `<filter id="${k}-w" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.4"/></filter>` +
    `<clipPath id="${k}-c"><rect x="2.5" y="2.5" width="43" height="43" rx="12"/></clipPath></defs>`;
  const floor = [8, 16, 24, 32, 40].map((x) => `<line x1="${24 + (x - 24) * 0.35}" y1="34" x2="${x + (x - 24) * 0.6}" y2="46"/>`).join('') +
    [36, 39, 43].map((y) => `<line x1="2" y1="${y}" x2="46" y2="${y}"/>`).join('');
  const body = defs + plate('#08080d', `url(#${k}-f)`, 0.8).replace('stroke-width', 'stroke-opacity=".6" stroke-width') +
    `<g clip-path="url(#${k}-c)"><g stroke="${VIOLET}" stroke-width=".4" opacity=".35">${floor}</g></g>` +
    `<g ${caps} filter="url(#${k}-w)" class="m pu" opacity=".95">${glyph(e, { stroke: `url(#${k}-f)`, fill: `url(#${k}-f)`, width: 3.2 })}</g>` +
    `<g ${caps}>${glyph(e, { stroke: '#d8fbff', fill: 'none', width: 1 }).replaceAll('fill="none" stroke="none"', 'fill="none" stroke="#d8fbff" stroke-width="1"')}</g>`;
  return head(title, body, `.pu{animation:pu 3.6s ease-in-out infinite alternate}@keyframes pu{from{opacity:.65}to{opacity:1}}${still}`);
}

/** The 16 px cut: same plate and colour idea, no detail or motion, a 3 px stroke (1 px at 16). */
function small(e: Engine, t: TreatmentId): string {
  const k = `${e.name}-${t}-sm`;
  const title = `${e.name} (${TREATMENTS.find((x) => x.id === t)!.name}, small)`;
  const fills: Record<TreatmentId, { ground: string; edge: string; paint: string; defs: string }> = {
    A: { ground: GROUND, edge: `url(#${k}-f)`, paint: `url(#${k}-f)`, defs: foil(`${k}-f`) },
    B: { ground: '#101a24', edge: `url(#${k}-f)`, paint: `url(#${k}-f)`, defs: foil(`${k}-f`, 60) },
    C: { ground: '#07080e', edge: 'none', paint: `url(#${k}-f)`, defs: `<linearGradient id="${k}-f" gradientUnits="userSpaceOnUse" x1="0" y1="42" x2="0" y2="6"><stop offset="0" stop-color="${ECTO}"/><stop offset="1" stop-color="${VIOLET}"/></linearGradient>` },
    D: { ground: '#08080d', edge: `url(#${k}-f)`, paint: '#d8fbff', defs: foil(`${k}-f`, 20) },
  };
  const f = fills[t];
  const body = `<defs>${f.defs}</defs>` + plate(f.ground, f.edge, 2) +
    `<g ${caps}>${glyph(e, { stroke: f.paint, fill: f.paint, width: 3.4 }, true)}</g>`;
  return head(title, body);
}

/** Flat mono glyph: currentColor, no plate, no detail, 3 px stroke. For the rail, menus and 16 px. */
function mono(e: Engine): string {
  return head(e.name, `<g ${caps}>${glyph(e, { stroke: 'currentColor', fill: 'currentColor', width: 3 }, true)}</g>`);
}


/** Full icon, its 16 px cut, or the mono glyph. `still` drops the icon's own motion (idle tiles are static). */
export type IconCut = 'full' | 'sm' | 'mono';
export function engineSvg(e: Engine, t: TreatmentId, cut: IconCut = 'full', still = false): string {
  const svg = cut === 'mono' ? mono(e) : cut === 'sm' ? small(e, t) : full(e, t);
  if (!still || cut !== 'full') return svg;
  // Same rule the SVG applies under Reduce Motion, applied always.
  return svg.replace('</style>', '.m{animation:none!important}.g{opacity:0!important}</style>');
}

export { ENGINES, TREATMENTS, ECTO, VIOLET, PINK, AMBER, GROUND };
