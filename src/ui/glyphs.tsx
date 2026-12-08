// ozo's glyph: maia-ui's named line glyphs (LineGlyph, shared with Starfield), plus 'engine:<name>' for an engine's
// own mono glyph (src/brand/engine-icons), for engine pages in the rail and palette.
import { LineGlyph } from 'maia-ui';
import { engineByName } from '../brand/engine-icons';
import { MonoGlyph } from '../brand/engine-icons/MonoGlyph';

export function Glyph({ name, size = 14, title }: { name: string; size?: number; title?: string }) {
  const eng = name.startsWith('engine:') ? engineByName(name.slice(7)) : undefined;
  if (eng) return <MonoGlyph engine={eng} size={size} title={title} />;
  return <LineGlyph name={name} size={size} label={title} className="glyph" />;
}
