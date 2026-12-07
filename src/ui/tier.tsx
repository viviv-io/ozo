// Script, Local AI, Free cloud or Paid: a badge on every tool and command, one global filter ("Script only",
// "Script + local", …) shared by Setup, the palette, Tools and the Library, and availability (is Ollama running?).
import { useEffect, useSyncExternalStore } from 'react';
import { TIER_LABEL, TIERS, fits, type Tier } from '../../modules/runs-on';
import { get } from '../api';
import '../flavour';
import { Badge, Select, type Tone } from 'maia-ui';

/** This build's ceiling: the most a tool may need. Tools above it are not offered by the server at all. */
export const BUILD_MAX: Tier = __OZO_FLAVOUR__ === 'full' ? 'paid' : __OZO_FLAVOUR__ === 'offline' ? 'local' : 'script';
const clamp = (t: Tier): Tier => (fits(t, BUILD_MAX) ? t : BUILD_MAX);

let max: Tier = clamp((localStorage.getItem('ozo.tier') as Tier) || 'paid');
const subs = new Set<() => void>();
export const setTier = (t: Tier) => { max = clamp(t); localStorage.setItem('ozo.tier', t); subs.forEach((f) => f()); };
export const useTier = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => max);
export const shows = (t: string | undefined) => fits((t as Tier) || 'script', max);

let avail: Record<Tier, string | null> = { script: null, local: null, cloud: null, paid: null };
let loaded = false;
const asubs = new Set<() => void>();
/** Why a tier can't run here right now, or null when it can. */
function load() {
  // The no-agent build never asks Ollama anything.
  const ollama = __OZO_AI__ ? get('/api/ollama').catch(() => ({ up: false, models: [] })) : Promise.resolve({ up: false, models: [] });
  Promise.all([ollama, get('/api/plugin').catch(() => null)]).then(([o, pl]) => {
    const off = !navigator.onLine ? 'unavailable offline' : null;
    const notHere = (t: Tier) => (fits(t, BUILD_MAX) ? null : `not in the ${__OZO_FLAVOUR__} build`);
    avail = {
      script: null,
      local: notHere('local') ?? (o.up ? null : 'Ollama isn’t running on this Mac'),
      cloud: notHere('cloud') ?? off ?? (o.up && o.models.some((m: { cloud: boolean }) => m.cloud) ? null : 'no free cloud model set up in Ollama'),
      paid: notHere('paid') ?? off ?? (pl?.batch ? null : 'no paid batch service set up in the project plugin'),
    };
    asubs.forEach((f) => f());
  });
}

export function useAvailability() {
  useEffect(() => {
    if (loaded) return; loaded = true;
    load();
    // Going offline or back online changes what can run now (full build).
    addEventListener('online', load); addEventListener('offline', load);
  }, []);
  return useSyncExternalStore((f) => { asubs.add(f); return () => { asubs.delete(f); }; }, () => avail);
}

const TIER_TONE: Record<Tier, Tone> = { script: 'neutral', local: 'live', cloud: 'info', paid: 'warn' };
export function TierBadge({ tier, note }: { tier?: string; note?: string }) {
  const t = ((tier as Tier) || 'script');
  const a = useAvailability();
  const badge = <Badge tone={TIER_TONE[t]} title={[TIER_LABEL[t], note, a[t]].filter(Boolean).join(' · ')}>{TIER_LABEL[t]}</Badge>;
  return a[t] ? <span className="tier-off">{badge}</span> : badge;
}
const OPTIONS: [Tier, string][] = [['script', 'Script only'], ['local', 'Script + local AI'], ['cloud', 'Script, local + free cloud'], ['paid', 'Everything']];
export function TierSelect() {
  const t = useTier();
  return <Select label="Which tools to show" layout="bare" title="Show tools that need at most this" value={t} onChange={setTier}
    options={OPTIONS.filter(([v]) => fits(v, BUILD_MAX)).map(([value, label]) => ({ value, label }))} />;
}
export { TIERS };
