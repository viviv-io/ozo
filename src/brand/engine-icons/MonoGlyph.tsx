// An engine's flat mono glyph as JSX (currentColor, no plate, no detail): for the rail, menus and other 16 px spots.
import { createElement } from 'react';
import type { Engine } from './engines';

const camel = (k: string) => k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

export function MonoGlyph({ engine, size = 14, title, strokeWidth = 3.6 }: { engine: Engine; size?: number; title?: string; strokeWidth?: number }) {
  return (
    <svg className="glyph engine-glyph" width={size} height={size} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} data-engine={engine.name}>
      {title && <title>{title}</title>}
      {engine.parts.filter((p) => !p.detail).map((p, i) => createElement(p.el, {
        key: i,
        ...Object.fromEntries(Object.entries(p.a).map(([k, v]) => [camel(k), v])),
        ...(p.fill ? { fill: 'currentColor', stroke: 'none' } : {}),
        ...(p.dim != null ? { opacity: Math.max(p.dim, 0.7) } : {}),
      }))}
    </svg>
  );
}
