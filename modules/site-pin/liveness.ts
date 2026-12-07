// When does a pushed Pages secret reach a gate? Cloudflare Pages applies a changed secret or variable to the NEXT deployment of that
// environment only; `wrangler pages secret put` does not redeploy. So a push is "live" once a deployment of the same environment, made
// after the push, has finished. Measured here from what the push recorded (its time) and what Cloudflare says about the project's
// deployments (read only, through the cloudflare module). Nothing here sends or reads a code.
import type { Push } from './index';

export interface Dep { environment: string; created: string | null; stage: string | null; status: string | null }
export type LiveState = 'failed' | 'waiting' | 'deploying' | 'live' | 'unknown';
export interface SiteLive { project: string; env: string; state: LiveState; pushedAt: string | null; deployedAt: string | null; note: string; /** Instant mode: seconds from set to the first time this site showed the new state. */ seconds?: number }

const ms = (iso: string | null | undefined) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? t : NaN; };

/** One project and environment: the push (both guest secrets must have gone) against its deployments. */
export function liveOf(project: string, env: string, pushes: readonly Push[], deps: readonly Dep[] | null): SiteLive {
  const mine = pushes.filter((p) => p.project === project && p.env === env && (p.secret === 'GUEST_EXPIRES' || p.secret === 'GUEST_PIN_HASH'));
  const base = { project, env, pushedAt: null as string | null, deployedAt: null as string | null };
  if (!mine.length) return { ...base, state: 'unknown', note: 'nothing pushed from this Mac yet' };
  const bad = mine.find((p) => !p.ok);
  const at = mine.map((p) => ms(p.at)).filter(Number.isFinite).sort((a, b) => b - a)[0] ?? NaN;
  const pushedAt = Number.isFinite(at) ? new Date(at).toISOString() : null;
  if (bad) return { ...base, pushedAt, state: 'failed', note: bad.note ?? 'the push failed' };
  if (!deps) return { ...base, pushedAt, state: 'unknown', note: 'Cloudflare is not connected, so a deployment cannot be checked' };
  const after = deps.filter((d) => d.environment === env && ms(d.created) >= at).sort((a, b) => ms(b.created) - ms(a.created));
  const done = after.find((d) => d.stage === 'deploy' && d.status === 'success');
  if (done) return { ...base, pushedAt, deployedAt: done.created, state: 'live', note: 'a deployment since the push has finished' };
  const going = after.find((d) => d.status === 'active' || d.status === 'idle' || d.stage !== 'deploy');
  if (going) return { ...base, pushedAt, state: 'deploying', note: 'a deployment is on its way' };
  if (after.length) return { ...base, pushedAt, state: 'waiting', note: 'the deployment since the push did not finish: deploy again' };
  return { ...base, pushedAt, state: 'waiting', note: 'pushed; it goes live with the next deployment' };
}

export function liveAll(projects: readonly string[], envs: readonly string[], pushes: readonly Push[], byProject: Record<string, Dep[]> | null): SiteLive[] {
  return projects.flatMap((p) => envs.map((e) => liveOf(p, e, pushes, byProject ? (byProject[p] ?? []) : null)));
}
