// Search and filters for the catalog (the Marketplace page and fetef can share them). Pure: no React, no DOM.
import { KINDS, type Kind, type PluginManifest } from './manifest';

export interface CatalogQuery { q?: string; kind?: Kind | 'all'; family?: string; tag?: string }

const hay = (m: PluginManifest): string =>
  [m.name, m.title, m.summary, m.family, m.kind, ...m.tags, ...m.presets.flatMap((p) => [p.name, ...(p.tags ?? [])])].join(' ').toLowerCase();

/** Items matching every word of the query and each chosen filter, in catalog order. */
export function filterCatalog(items: readonly PluginManifest[], q: CatalogQuery): PluginManifest[] {
  const words = (q.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((m) =>
    (!q.kind || q.kind === 'all' || m.kind === q.kind)
    && (!q.family || m.family === q.family)
    && (!q.tag || m.tags.includes(q.tag))
    && (!words.length || words.every((w) => hay(m).includes(w))));
}

export interface Facet { value: string; count: number }

const count = (vals: readonly string[]): Facet[] => {
  const n = new Map<string, number>();
  for (const v of vals) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n].map(([value, c]) => ({ value, count: c }));
};

/** Kinds (in KINDS order), families and tags (most used first), for the filter rows. */
export function facets(items: readonly PluginManifest[]): { kinds: Facet[]; families: Facet[]; tags: Facet[] } {
  const kinds = count(items.map((m) => m.kind)).sort((a, b) => KINDS.indexOf(a.value as Kind) - KINDS.indexOf(b.value as Kind));
  const families = count(items.map((m) => m.family)).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  const tags = count(items.flatMap((m) => m.tags)).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  return { kinds, families, tags };
}
