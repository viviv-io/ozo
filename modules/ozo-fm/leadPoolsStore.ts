// The lead tuning overlay's settings, kept per machine: which genres keep pipip and each genre's weighted pool
// (leadPick.ts). Plain JSON, so a tuned set can be copied out and pasted into leadPick.ts as the new built-in.
import { setLeadPools, voiceFor, type LeadPools } from './leadPick';

export const POOLS_KEY = 'ozo:fm:lead-pools:v1';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Reads settings from text, keeping only what is valid (unknown voices and bad weights dropped). Throws on non-JSON. */
export function parsePools(text: string): LeadPools {
  const raw = JSON.parse(text) as unknown;
  if (!raw || typeof raw !== 'object') throw new Error('Not a settings object');
  const o = raw as { chip?: unknown; pools?: unknown };
  const out: LeadPools = {};
  if (Array.isArray(o.chip)) out.chip = o.chip.filter((x): x is string => typeof x === 'string');
  if (o.pools && typeof o.pools === 'object') {
    out.pools = {};
    for (const [g, list] of Object.entries(o.pools as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const pool = list.filter((e): e is [string, number] => Array.isArray(e) && typeof e[0] === 'string' && !!voiceFor(e[0]) && typeof e[1] === 'number' && e[1] >= 0 && e[1] <= 16).map((e) => [e[0], Math.round(e[1])] as [string, number]);
      out.pools[g] = pool;
    }
  }
  return out;
}

export const poolsText = (p: LeadPools): string => JSON.stringify(p, null, 1);

/** The saved settings (empty when none or unreadable). */
export function loadPools(store: Store | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): LeadPools {
  try { const t = store?.getItem(POOLS_KEY); return t ? parsePools(t) : {}; } catch { return {}; }
}
/** Saves and applies from the next phrase written. Empty settings clear the saved copy. */
export function applyPools(p: LeadPools, store: Store | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): void {
  const empty = !p.chip && !Object.keys(p.pools ?? {}).length;
  setLeadPools(empty ? null : p);
  try { if (empty) store?.removeItem(POOLS_KEY); else store?.setItem(POOLS_KEY, poolsText(p)); } catch { /* storage full or private: still applied for this visit */ }
}
