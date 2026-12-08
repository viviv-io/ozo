// Every pop's icon, one call for any place that lists pops (the pops panel and strip, fetef, the toolbag, a launcher):
// a glyph name for src/ui/glyphs.tsx's <Glyph name=… />. Its own hand-made glyph first, then its engine's, then one
// generated from its words (glyphGen.ts). No React here.
import { engineByName } from '../../src/brand/engine-icons';
import { popGlyph } from './library';
import { pops, type PopListing } from './registry';

const hasEngine = (n: string) => !!engineByName(n);

/** The glyph name a pop shows: `<Glyph name={popIcon(p)} />`. */
export const popIcon = (p: PopListing): string => popGlyph(p, hasEngine);

/** The glyph name for a pop id (an alias opens its pop), or undefined when no such pop is registered or listed. */
export function popIconById(id: string): string | undefined {
  const want = pops.resolve(id);
  const p = pops.library().find((x) => x.id === want);
  return p ? popIcon(p) : undefined;
}

/** The glyph name for a shortcut-registry command that opens a pop (`pop.<id>`, or a listed pop's own command). */
export function popIconForCommand(commandId: string): string | undefined {
  for (const p of pops.library()) if ((p.command ?? `pop.${p.id}`) === commandId) return popIcon(p);
  return undefined;
}
