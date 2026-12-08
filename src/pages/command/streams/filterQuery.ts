// Shared typeahead filter for dense Streams/cockpit pickers (folof chips, moods, looks, stations, genre blend).
// Every typed word must appear in the haystack (case-insensitive). Empty query keeps everything.

/** Split a query into lowercased words (whitespace). */
export const filterWords = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);

/** True when every word of `q` is in `hay` (already lowercased or mixed). Empty `q` matches. */
export function matchesFilter(hay: string, q: string): boolean {
  const w = filterWords(q);
  if (!w.length) return true;
  const h = hay.toLowerCase();
  return w.every((x) => h.includes(x));
}

/** Narrow a list by a haystack built from each item. */
export function filterByQuery<T>(items: readonly T[], q: string, hayOf: (item: T) => string): T[] {
  const w = filterWords(q);
  if (!w.length) return [...items];
  return items.filter((item) => {
    const h = hayOf(item).toLowerCase();
    return w.every((x) => h.includes(x));
  });
}
