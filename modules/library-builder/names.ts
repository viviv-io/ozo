// Optional names from a local model (qwen3:8b on Ollama): a prompt from the measured items, and a strict check of
// what comes back. Names are only a label; the file's recipe and tags never depend on them. The plain-script name
// (the spec's own) stays when the model is off, slow or wrong.
import type { BuiltItem } from './types';

export interface NameItem { id: string; category: string; engine: string; preset: string; tags: string[]; key: string; tempo: number | null }

export const nameItems = (xs: readonly Pick<BuiltItem, 'spec' | 'tags'>[]): NameItem[] =>
  xs.map((b) => ({ id: b.spec.id, category: b.spec.category, engine: b.spec.engineName, preset: b.spec.preset, tags: b.tags.slice(0, 10), key: b.spec.key, tempo: b.spec.tempo }));

export function namePrompt(items: readonly NameItem[]): string {
  return [
    'You name sounds in a sample pack. For each item give a short evocative name: 2 to 4 plain English words, lower case,',
    'no artist, band, brand, product, plugin or company names, no numbers, no punctuation. Use the tags (bright, dark, punchy, sub...)',
    'and the category. Reply with JSON only: {"names": {"<id>": "<name>", ...}}.',
    JSON.stringify(items),
    '/no_think',
  ].join('\n');
}

/** Words a name must never carry (makers and products a sound might be mistaken for); lower case. */
export const BANNED = ['808', '909', '303', 'tr', 'tb', 'roland', 'moog', 'korg', 'yamaha', 'dx7', 'serum', 'massive', 'sylenth', 'splice', 'native', 'arturia', 'ableton', 'kontakt', 'omnisphere', 'vital', 'virtual', 'riot', 'skrillex', 'deadmau5'];

/** Keep only names that pass: a known id, 2 to 4 words of letters, nothing banned, no repeats. */
export function checkNames(raw: string, ids: readonly string[]): Record<string, string> {
  let parsed: unknown;
  const m = /\{[\s\S]*\}/.exec(raw.replace(/<think>[\s\S]*?<\/think>/g, ''));
  try { parsed = JSON.parse(m?.[0] ?? '{}'); } catch { return {}; }
  const names = (parsed as { names?: Record<string, unknown> }).names ?? {};
  const out: Record<string, string> = {};
  const seen = new Set<string>();
  for (const id of ids) {
    const v = names[id];
    if (typeof v !== 'string') continue;
    const n = v.toLowerCase().replace(/[^a-z\s'-]/g, ' ').replace(/\s+/g, ' ').trim();
    const words = n.split(' ');
    if (words.length < 2 || words.length > 4 || n.length > 40) continue;
    if (words.some((w) => BANNED.includes(w))) continue;
    if (seen.has(n)) continue;
    seen.add(n); out[id] = n;
  }
  return out;
}
