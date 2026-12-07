// What a tool needs to run: a plain script, a local model (Ollama), a free cloud model, or a paid service.
// Read from `runs_on` in a manifest (Staging/tools.json, songflow settings) when it is there; otherwise a cautious guess.

export const TIERS = ['script', 'local', 'cloud', 'paid'] as const;
export type Tier = (typeof TIERS)[number];
export const TIER_LABEL: Record<Tier, string> = { script: 'Script', local: 'Local AI', cloud: 'Free cloud', paid: 'Paid' };
export const rank = (t: Tier) => TIERS.indexOf(t);
/** True when a tool needing `t` fits under the filter `max` ("script only", "script + local", …). */
export const fits = (t: Tier, max: Tier) => rank(t) <= rank(max);

const ALIASES: Record<string, Tier> = { script: 'script', none: 'script', numpy: 'script', local: 'local', ollama: 'local', 'local ai': 'local', 'local model': 'local', cloud: 'cloud', 'free cloud': 'cloud', 'ollama cloud': 'cloud', paid: 'paid', service: 'paid', batch: 'paid', claude: 'paid', copilot: 'paid' };
/** runs_on may be a word, a list (the most it may need wins) or { needs, optional }. */
export function parse(v: unknown): Tier | null {
  if (!v) return null;
  if (typeof v === 'string') return ALIASES[v.toLowerCase()] ?? null;
  if (Array.isArray(v)) { const ts = v.map(parse).filter(Boolean) as Tier[]; return ts.length ? ts.sort((a, b) => rank(b) - rank(a))[0] : null; }
  if (typeof v === 'object') return parse((v as { needs?: unknown }).needs ?? (v as { tier?: unknown }).tier);
  return null;
}
/** A manifest tool's tier: its runs_on, else a guess from its name and access. */
export function guess(name: string, access = '', declared?: unknown): Tier {
  return parse(declared) ?? (/batch/i.test(name) ? 'paid' : access === 'suggest' || /agent|suggest|retag|words/i.test(name) ? 'local' : 'script');
}
