// The Sites page's "Needs Attention" list: what is failing right now, from the deploy records, nothing invented.
// A failed smoke test (live or on a waiting preview), a failed build or check, a pipeline error, a site that is down,
// and a gate that did not take. Playwright or other test results appear here only when the pipeline records them as a
// failed step; there is no separate Playwright feed yet.
import type { Overview } from './index';

export type Kind = 'Smoke Test' | 'Build' | 'Tests' | 'Deploy' | 'Pipeline' | 'Down' | 'Gate';
export interface Item { id: string; site: string; kind: Kind; title: string; detail: string; sev: 'bad' | 'warn' }

const kindOfStep = (step: string | null): Kind => (/smoke/i.test(step ?? '') ? 'Smoke Test' : /check|test/i.test(step ?? '') ? 'Tests' : /build|prepare/i.test(step ?? '') ? 'Build' : 'Deploy');
const time = (s: string | null | undefined) => (s ? Date.parse(s) || 0 : 0);

export function attentionOf(o: Pick<Overview, 'sites' | 'history'>): Item[] {
  const out: Item[] = [];
  for (const s of o.sites) {
    if (s.live?.smoke?.result === 'fail') out.push({ id: `${s.id}:smoke`, site: s.id, kind: 'Smoke Test', title: `${s.id}: the smoke test says fail`, detail: s.live.smoke.note || 'On the live deploy.', sev: 'bad' });
    for (const a of s.pipeline?.awaiting ?? []) {
      if (a.smoke === 'fail' && !a.superseded) out.push({ id: `${s.id}:await:${a.commit}`, site: s.id, kind: 'Smoke Test', title: `${s.id}: the preview at ${a.commit} failed its smoke test`, detail: 'It cannot go live.', sev: 'bad' });
    }
    if (s.pipeline?.error) out.push({ id: `${s.id}:pipe`, site: s.id, kind: 'Pipeline', title: `${s.id}: the pipeline stopped`, detail: s.pipeline.error, sev: 'bad' });
    const fail = (o.history[s.id] ?? []).find((r) => r.kind === 'fail');
    // A later smoke test that passed on this site means the pipeline has moved on (a rebuilt preview, a new commit): the old failure
    // is history, not something needing attention.
    const cleared = !!fail && (o.history[s.id] ?? []).some((r) => r.kind === 'smoke' && r.smoke?.result === 'pass' && time(r.at) > time(fail.at));
    if (fail && !cleared && time(fail.at) > time(s.live?.at)) out.push({ id: `${s.id}:fail:${fail.commit}`, site: s.id, kind: kindOfStep(fail.step), title: `${s.id}: a ${fail.target ?? ''} ${kindOfStep(fail.step) === 'Build' ? 'build' : 'step'} failed`.replace('  ', ' '), detail: `${fail.commit ?? ''}${fail.step ? ` at ${fail.step}` : ''}${fail.note ? `: ${fail.note}` : ''}`.trim(), sev: 'bad' });
    if (s.health.state === 'down') out.push({ id: `${s.id}:down`, site: s.id, kind: 'Down', title: `${s.id}: not answering`, detail: s.health.code ? `Answered ${s.health.code}.` : 'No answer.', sev: 'bad' });
    if (s.gate.pin === 'failed' || s.gate.owner === 'failed') out.push({ id: `${s.id}:gate`, site: s.id, kind: 'Gate', title: `${s.id}: the gate did not take`, detail: 'The last push of its PIN or owner key failed.', sev: 'warn' });
  }
  return out.sort((a, b) => (a.sev === b.sev ? 0 : a.sev === 'bad' ? -1 : 1));
}
