// Simple line glyphs for tag families and tags (no emoji). 16×16, stroke currentColor.
import type { ReactNode } from 'react';
import { engineByName } from '../brand/engine-icons';
import { MonoGlyph } from '../brand/engine-icons/MonoGlyph';
import { genGlyphPath } from '../../modules/pops/glyphGen';

const P: Record<string, ReactNode> = {
  dot: <circle cx="8" cy="8" r="2.2" />,
  spark: <path d="M8 2v4M8 10v4M2 8h4M10 8h4" />,
  wave: <path d="M1.5 8c1.6-4 3.2-4 4.8 0s3.2 4 4.8 0 2.4-3 3.4-2" />,
  saw: <path d="M1.5 12 6 4v8l4.5-8v8L14.5 4" />,
  square: <path d="M1.5 11V5h4v6h4V5h5" />,
  noise: <path d="M1.5 9l1.5-3 1.5 5 1.5-7 1.5 6 1.5-4 1.5 5 1.5-6 1.5 4 1.5-2" />,
  drop: <path d="M8 2v9M4.5 7.5 8 11l3.5-3.5M3 14h10" />,
  rise: <path d="M2 13 13 3M8 3h5v5" />,
  fall: <path d="M2 3l11 10M8 13h5V8" />,
  ring: <circle cx="8" cy="8" r="5" />,
  grid: <path d="M2 5.5h12M2 10.5h12M5.5 2v12M10.5 2v12" />,
  shard: <path d="M8 1.5 13.5 9 7 14.5 2.5 6z" />,
  moon: <path d="M11 2.5a5.5 5.5 0 1 0 2.5 9A6 6 0 0 1 11 2.5z" />,
  sun: <><circle cx="8" cy="8" r="2.6" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></>,
  eye: <><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="1.8" /></>,
  bolt: <path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z" />,
  tape: <><circle cx="5" cy="8" r="2.5" /><circle cx="11" cy="8" r="2.5" /><path d="M5 10.5h6" /></>,
  glitch: <path d="M2 4h5v3H4v3h6v-3h4M9 12h5" />,
  floor: <path d="M1.5 12.5h13M3 9.5h10M5 6.5h6" />,
  star: <path d="M8 2l1.8 3.9 4.2.5-3.1 2.9.8 4.2L8 11.4 4.3 13.5l.8-4.2L2 6.4l4.2-.5z" />,
  // app glyphs
  play: <path d="M5 3.5v9l7-4.5z" />,
  pause: <path d="M5 3.5v9M11 3.5v9" />,
  library: <path d="M2.5 2.5v11M6 2.5v11M9.5 3l3.5 10.5" />,
  review: <path d="M2.5 8.5 6 12l7.5-8" />,
  credit: <><circle cx="8" cy="8" r="6" /><path d="M10.2 6a2.6 2.6 0 1 0 0 4" /></>,
  tag: <><path d="M2 2h6l6 6-6 6-6-6z" /><circle cx="5.2" cy="5.2" r="1" /></>,
  meld: <><circle cx="6" cy="8" r="4" /><circle cx="10" cy="8" r="4" /></>,
  agent: <><rect x="2.5" y="4" width="11" height="8.5" rx="2" /><path d="M8 1.5V4M6 8h.01M10 8h.01" /></>,
  song: <path d="M6 12.5V3l7.5-1.5V11M6 12.5a2 2 0 1 1-2-2 2 2 0 0 1 2 2zM13.5 11a2 2 0 1 1-2-2 2 2 0 0 1 2 2z" />,
  mixer: <path d="M4 2v12M8 2v12M12 2v12M2.5 10h3M6.5 5h3M10.5 8h3" />,
  web: <><circle cx="8" cy="8" r="6" /><path d="M2 8h12M8 2c-2.4 2.2-2.4 9.8 0 12M8 2c2.4 2.2 2.4 9.8 0 12" /></>,
  holo: <path d="M8 1.5 14 5v6l-6 3.5L2 11V5zM8 1.5v13M2 5l12 6M14 5 2 11" />,
  hardware: <><rect x="1.5" y="4" width="13" height="8" rx="1.5" /><circle cx="5" cy="8" r="1.5" /><circle cx="11" cy="8" r="1.5" /></>,
  generate: <path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l2 2M10 10l2 2M4 12l2-2M10 6l2-2" />,
  create: <path d="M3 13l7-7 2 2-7 7H3zM10 6l1.5-1.5a1.4 1.4 0 0 1 2 2L12 8M3 3.5h3M4.5 2v3" />,
  instruments: <path d="M2 11.5c2-5 4-7 6-3.5s4 1.5 6-3.5M2 13.5h12" />,
  tracker: <path d="M2.5 2.5h11v11h-11zM6.5 2.5v11M10 2.5v11M2.5 6h11M2.5 9.5h11" />,
  keys: <path d="M2 3h12v10H2zM5.5 3v6M8 3v6M10.5 3v6M4.5 9h2M7 9h2M9.5 9h2M5.5 9v4M8 9v4M10.5 9v4" />,
  tools: <path d="M10 2.5a3 3 0 0 0-3.5 4L2.5 10.5l3 3 4-4a3 3 0 0 0 4-3.5l-2 2-2-.5-.5-2z" />,
  projects: <path d="M1.5 4.5h5l1.5 1.5h6.5v7.5h-13z" />,
  tidy: <path d="M3 13.5h10M5 13.5 6 6h4l1 7.5M7 6V2.5h2V6" />,
  docs: <path d="M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3M5.5 8h5M5.5 10.5h5" />,
  setup: <><circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></>,
  command: <path d="M6 6V4.5A1.5 1.5 0 1 0 4.5 6H11.5A1.5 1.5 0 1 0 10 4.5v7a1.5 1.5 0 1 0 1.5-1.5h-7A1.5 1.5 0 1 0 6 11.5z" />,
  home: <path d="M2 7.5 8 2.5l6 5V14H2z" />,
  folder: <path d="M1.5 4.5h5l1.5 1.5h6.5v7.5h-13z" />,
  search: <><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5 14 14" /></>,
  close: <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />,
  plus: <path d="M8 2.5v11M2.5 8h11" />,
  // pops panel glyphs (7 Dec 2026): the pops and the panel's tools, in the same 16 px line style
  pop: <><circle cx="8" cy="7.5" r="5" /><path d="M5.5 13.5 4 15M6.2 6.2a2 2 0 0 1 2-1.6" /></>,
  capture: <><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.4" /><path d="M8 2v1.5" /></>,
  punup: <path d="M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9zM11.25 4.75h.01" />,
  radio: <><rect x="1.5" y="5.5" width="13" height="8" rx="1.5" /><circle cx="10.5" cy="9.5" r="2" /><path d="M4 8.5h3M4 11h3M4.5 5.5 11 2" /></>,
  loop: <path d="M12.5 6A5 5 0 1 0 13 9.5M12.5 2.5V6H9" />,
  market: <><path d="M2.5 6h11l-1 7.5h-9z" /><path d="M5.5 6V4.5a2.5 2.5 0 0 1 5 0V6" /></>,
  pin: <path d="M6 2.5h4M7 2.5v4L4.5 9h7L9 6.5v-4M8 9v4.5" />,
  pinned: <><path d="M6 2.5h4M7 2.5v4L4.5 9h7L9 6.5v-4M8 9v4.5" /><path d="M5 6.5h6" /></>,
  panel: <><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><path d="M10 2.5v11M11.5 5.5h1.5M11.5 8h1.5" /></>,
};

export function Glyph({ name, size = 14, title }: { name: string; size?: number; title?: string }) {
  // 'engine:<name>': an engine's own mono glyph (src/brand/engine-icons), for engine pages in the rail and palette.
  const eng = name.startsWith('engine:') ? engineByName(name.slice(7)) : undefined;
  if (eng) return <MonoGlyph engine={eng} size={size} title={title} />;
  // 'gen:<motif>.<accent>.<corner>': a glyph generated for a pop with none of its own (modules/pops/glyphGen.ts), same style.
  const gen = name.startsWith('gen:') ? genGlyphPath(name) : undefined;
  return (
    <svg className="glyph" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      {gen ? <path d={gen} /> : P[name] ?? P.dot}
    </svg>
  );
}
export const GLYPH_NAMES = Object.keys(P);
