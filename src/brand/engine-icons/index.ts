// Engine icons: one icon per ozo engine, in four holographic treatments (C, projected hologram, is the default; the
// owner picked all four on 6 Dec 2026 and the others are a Setup preference). Glyph data: ./engines.ts. SVG: ./render.ts.
import { ENGINES, TREATMENTS, type Engine, type TreatmentId } from './engines';
import { engineSvg, type IconCut } from './render';

export { ENGINES, TREATMENTS, type Engine, type TreatmentId, type IconCut };
export const DEFAULT_TREATMENT: TreatmentId = 'C';

/** An engine by its public palindrome, its code name, or an Instruments registry id ('three-osc', 'pipip'). */
export function engineByName(key: string | undefined | null): Engine | undefined {
  if (!key) return undefined;
  const k = key.toLowerCase();
  return ENGINES.find((e) => e.name === k) ?? ENGINES.find((e) => e.code === k) ?? (k === 'chip-keys' || k === 'chip' ? ENGINES.find((e) => e.name === 'pipip') : undefined);
}

export const isTreatment = (t: unknown): t is TreatmentId => TREATMENTS.some((x) => x.id === t);

const cache = new Map<string, string>();
/** The icon as a data: URI for an <img> (cached). An img keeps each icon's gradient ids to itself. */
export function engineIconUri(e: Engine, t: TreatmentId, cut: IconCut = 'full', still = true): string {
  const k = `${e.name}|${t}|${cut}|${still ? 1 : 0}`;
  let uri = cache.get(k);
  if (!uri) {
    uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(engineSvg(e, t, cut, still))}`;
    cache.set(k, uri);
  }
  return uri;
}

/** Which cut suits a size in CSS px: the 16 px cut up to 24, the full icon above. */
export const cutFor = (size: number): IconCut => (size <= 24 ? 'sm' : 'full');
