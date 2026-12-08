import { useState } from 'react';
import { get, post } from '../api';
import { Empty } from '../ui/bits';
import { contextProps } from '../ui/contextMenu';
import { PrimaryButton, Segmented, Select, toast, PageFrame, confirm, useLoad } from 'maia-ui';

interface Set { name: string; path: string; modified: number }
interface Proj { path: string; name: string; area: string; sets: Set[]; modified: number; status: string }

/** Projects: songs, sets, lessons and sampling sessions with a status; start something; ideas. */
export default function Projects() {
  const { data, reload } = useLoad(() => get<{ projects: Proj[]; statuses: string[]; templates: string[] }>('/api/projects'));
  const ideas = useLoad(() => get<{ open: string[] }>('/api/ideas'));
  const [kind, setKind] = useState('song'), [name, setName] = useState(''), [template, setTemplate] = useState(''), [sections, setSections] = useState('Intro:16,Build:8,Drop:16,Break:8,Drop:16,Outro:8');
  const [idea, setIdea] = useState('');
  const areas = [...new Set((data?.projects ?? []).map((p) => p.area))];
  const status = async (p: Proj, s: string) => { await post('/api/projects/status', { path: p.path, status: s }).catch((e) => toast(e.message, 'error')); reload(); };
  const openLive = async (set: Set) => {
    if (!(await confirm({ title: `Open ${set.name} in Live?`, body: 'If Live has a set open with unsaved work, it will ask you to save it first. Nothing is saved for you.', ok: 'Open in Live' }))) return;
    post('/api/open-live', { path: set.path, confirmed: true }).then(() => toast('Opening in Live')).catch((e) => toast(e.message, 'error'));
  };
  const start = async () => {
    try { const r = await post('/api/projects/new', { kind, name, template: template || undefined, sections }); toast(`Made ${r.als ?? r.path ?? name}`); setName(''); reload(); }
    catch (e) { toast((e as Error).message, 'error'); }
  };
  const menu = (p: Proj) => contextProps(() => [
    { items: [...p.sets.slice(0, 4).map((s) => ({ id: `open-${s.path}`, label: `Open ${s.name} in Live…`, run: () => openLive(s) })), { id: 'finder', label: 'Show in Finder', run: () => post('/api/reveal', { path: p.path }) }] },
    { title: 'Status', items: (data?.statuses ?? []).map((s) => ({ id: s, label: s[0].toUpperCase() + s.slice(1), checked: p.status === s, run: () => status(p, s) })) },
  ], p.name);
  return (
    <PageFrame title="Projects" line="Songs, performance sets, lessons and sampling sessions. Right-click one to set its status or open a set in Live (it asks first).">
      <div className="card stack" style={{ marginBottom: 14 }}>
        <h3>Start something</h3>
        <div className="row">
          <Segmented label="What to start" value={kind} onChange={setKind} options={['song', 'performance', 'lesson', 'sampling'].map((k) => ({ value: k, label: k }))} />
          <input className="inp" style={{ maxWidth: 260 }} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          {kind !== 'sampling' && <Select label="Template" layout="bare" value={template} onChange={setTemplate} options={[{ value: '', label: 'Default template' }, ...(data?.templates ?? []).map((t) => ({ value: t, label: t }))]} />}
          {kind !== 'sampling' && <input className="inp" style={{ maxWidth: 360 }} value={sections} onChange={(e) => setSections(e.target.value)} title="Structure track sections, name:bars" />}
          <PrimaryButton disabled={!name.trim()} onClick={start}>Make it</PrimaryButton>
        </div>
        <p className="faint" style={{ margin: 0, fontSize: 12 }}>Copies a template into a new folder with a Structure track. It never overwrites, and it doesn’t open Live.</p>
      </div>
      <div className="cols" style={{ gridTemplateColumns: 'minmax(0,1fr) 340px' }}>
        <div>{areas.map((a) => (
          <div key={a}>
            <div className="group-head"><b>{a}</b></div>
            <div className="grid">{data!.projects.filter((p) => p.area === a).map((p) => (
              <div key={p.path} className="card" {...menu(p)}>
                <div className="row" style={{ justifyContent: 'space-between' }}><b style={{ fontSize: 13.5 }}>{p.name}</b>
                  <Select label={`Status of ${p.name}`} layout="bare" value={p.status} onChange={(v) => status(p, v)} options={data!.statuses.map((s) => ({ value: s, label: s }))} /></div>
                <small className="faint">{p.sets.length} set{p.sets.length === 1 ? '' : 's'}{p.modified ? ` · ${new Date(p.modified).toLocaleDateString()}` : ''}</small>
              </div>
            ))}</div>
          </div>
        ))}{!data && <Empty>Loading…</Empty>}</div>
        <div className="card stack">
          <h3>Ideas</h3>
          <div className="row"><input className="inp" aria-label="New idea" style={{ flex: 1 }} placeholder="Log an idea (dated, in IDEAS.md)" value={idea} onChange={(e) => setIdea(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && idea && post('/api/ideas', { text: idea }).then(() => { setIdea(''); ideas.reload(); toast('Logged'); })} /></div>
          {ideas.data?.open.slice().reverse().slice(0, 30).map((l, i) => <p key={i} className="dim" style={{ margin: 0, fontSize: 12.5 }}>{l.replace(/^[-*]\s*/, '')}</p>)}
        </div>
      </div>
    </PageFrame>
  );
}
