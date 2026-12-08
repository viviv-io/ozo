import { useState } from 'react';
import { emit, get, post } from '../api';
import { useRoute } from '../router';
import { Empty } from '../ui/bits';
import { TierBadge, TierSelect, shows, useAvailability, useTier } from '../ui/tier';
import { Checkbox, PillButton, PrimaryButton, Select, toast, PageFrame, confirm, useLoad } from 'maia-ui';

interface Field { key: string; label: string; kind: 'files' | 'file' | 'number' | 'text' | 'flag' | 'takes'; hint?: string; required?: boolean; default?: unknown; min?: number; max?: number; step?: number }
interface Tool { id: string; name: string; group: string; skill?: string; what: string; writes: string; command: string; fields: Field[]; confirms: boolean; runsOn: string; runsNote?: string }
interface MTool { name: string; access: string; description: string; argv: string[]; params: Record<string, { type: string; description?: string; enum?: string[] }>; runsOn: string }

/** The project's tools: ozo's cards (with forms) and every tool in Staging/tools.json. Each run streams its steps. */
export default function Runs() {
  const { qs } = useRoute();
  const { data } = useLoad(() => get<{ tools: Tool[]; skills: { id: string; description: string; source: string }[]; manifest: MTool[] }>('/api/tools'));
  const form = qs.get('form') ?? '';
  const [open, setOpen] = useState(form.startsWith('tool:') ? form.slice(5) : form.startsWith('manifest:') ? `m:${form.slice(9)}` : '');
  useTier();
  const tools = (data?.tools ?? []).filter((t) => shows(t.runsOn));
  const groups = [...new Set(tools.map((t) => t.group))];
  return (
    <PageFrame title="Tools" line="Every tool here is one of the project’s own scripts. A run shows its steps live in Runs. Owner-only tools (approve, reject, ban) stay on their own pages with a confirm." actions={<TierSelect />}>
      {!data && <Empty>Loading…</Empty>}
      {groups.map((g) => (
        <div key={g} style={{ marginBottom: 18 }}>
          <div className="group-head"><b>{g}</b></div>
          <div className="grid wide">{tools.filter((t) => t.group === g).map((t) => <ToolCard key={t.id} t={t} open={open === t.id} setOpen={(o) => setOpen(o ? t.id : '')} skill={data!.skills.find((s) => s.id === t.skill)?.description} />)}</div>
        </div>
      ))}
      {data && <>
        <div className="group-head"><b>Staging/tools.json</b><span className="faint">the manifest local agents use too</span></div>
        <div className="grid wide">{data.manifest.filter((t) => shows(t.runsOn)).map((t) => <ManifestCard key={t.name} t={t} open={open === `m:${t.name}`} setOpen={(o) => setOpen(o ? `m:${t.name}` : '')} />)}</div>
      </>}
    </PageFrame>
  );
}

function ToolCard({ t, open, setOpen, skill }: { t: Tool; open: boolean; setOpen: (o: boolean) => void; skill?: string }) {
  const why = useAvailability()[t.runsOn as 'script'];
  const [args, setArgs] = useState<Record<string, unknown>>(Object.fromEntries(t.fields.filter((f) => 'default' in f).map((f) => [f.key, f.default])));
  const run = async () => {
    try {
      if (t.confirms && !(await confirm({ title: `Run ${t.name}?`, body: <>{t.what}<br /><br /><span className="mono">{t.command}</span></>, ok: 'Run' }))) return;
      const j = await post('/api/run', { tool: t.id, args, confirmed: true });
      emit({ type: 'job', job: j });
    } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <div className={`card stack ${why ? 'unavailable' : ''}`}>
      <div className="row" style={{ justifyContent: 'space-between' }}><h3 style={{ margin: 0 }}>{t.name} <TierBadge tier={t.runsOn} note={t.runsNote} /></h3><PillButton size="sm" disabled={!!why} title={why ?? undefined} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Use'}</PillButton></div>
      {why && <small className="faint">Can’t run here: {why}.</small>}
      <p className="dim" style={{ margin: 0, fontSize: 13 }}>{t.what}</p>
      {skill && <p className="faint" style={{ margin: 0, fontSize: 12 }} title={skill}>Skill: {skill.slice(0, 140)}{skill.length > 140 ? '…' : ''}</p>}
      {open && <>
        {t.fields.map((f) => f.kind === 'flag' ? <Checkbox key={f.key} label={`${f.label}${f.required ? ' *' : ''}`} description={f.hint} checked={Boolean(args[f.key])} onChange={(v) => setArgs({ ...args, [f.key]: v })} /> : (
          <label key={f.key} className="lab">{f.label}{f.required ? ' *' : ''}
            {f.kind === 'number' ? <input className="inp" type="number" min={f.min} max={f.max} step={f.step} value={String(args[f.key] ?? '')} onChange={(e) => setArgs({ ...args, [f.key]: Number(e.target.value) })} />
                : <input className="inp" value={Array.isArray(args[f.key]) ? (args[f.key] as string[]).join('\n') : String(args[f.key] ?? '')} placeholder={f.hint ?? (f.kind === 'files' ? 'paths, one per line or comma separated' : '')}
                  onChange={(e) => setArgs({ ...args, [f.key]: f.kind === 'files' || f.kind === 'takes' ? e.target.value.split(/[\n,]/).map((x) => x.trim()).filter(Boolean) : e.target.value })} />}
            {f.hint && f.kind !== 'text' && <small className="faint">{f.hint}</small>}
          </label>
        ))}
        <p className="mono faint" style={{ margin: 0 }}>{t.command}</p>
        <p className="faint" style={{ margin: 0, fontSize: 12 }}>Writes: {t.writes}</p>
        <div className="row end"><PrimaryButton onClick={run}>Run</PrimaryButton></div>
      </>}
    </div>
  );
}

function ManifestCard({ t, open, setOpen }: { t: MTool; open: boolean; setOpen: (o: boolean) => void }) {
  const [args, setArgs] = useState<Record<string, string>>({});
  const owner = t.access === 'owner' || t.access === 'vill';
  const why = useAvailability()[t.runsOn as 'script'];
  const run = async () => { try { emit({ type: 'job', job: await post('/api/run-manifest', { name: t.name, args }) }); } catch (e) { toast((e as Error).message, 'error'); } };
  return (
    <div className={`card stack ${why ? 'unavailable' : ''}`}>
      <div className="row" style={{ justifyContent: 'space-between' }}><h3 style={{ margin: 0 }}>{t.name} <span className="faint" style={{ fontWeight: 400 }}>{t.access}</span> <TierBadge tier={t.runsOn} /></h3>
        {!owner && <PillButton size="sm" disabled={!!why} title={why ?? undefined} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Use'}</PillButton>}</div>
      {why && <small className="faint">Can’t run here: {why}.</small>}
      <p className="dim" style={{ margin: 0, fontSize: 13 }}>{t.description}</p>
      {owner && <p className="faint" style={{ margin: 0, fontSize: 12 }}>Your decision: done from its own page (Review, Staging, Tags) with a confirm.</p>}
      {open && <>
        {Object.entries(t.params).map(([k, p]) => (
          <label key={k} className="lab">{k}{p.enum
            ? <Select label={k} layout="bare" value={args[k] ?? ''} onChange={(v) => setArgs({ ...args, [k]: v })} options={[{ value: '', label: '(not set)' }, ...p.enum.map((x) => ({ value: x, label: x }))]} />
            : <input className="inp" value={args[k] ?? ''} onChange={(e) => setArgs({ ...args, [k]: e.target.value })} placeholder={p.description} />}</label>
        ))}
        <p className="mono faint" style={{ margin: 0 }}>{t.argv.join(' ')}</p>
        <div className="row end"><PrimaryButton onClick={run}>Run</PrimaryButton></div>
      </>}
    </div>
  );
}
