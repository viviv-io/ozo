import { useState } from 'react';
import { get, post } from '../api';
import { Empty, bytes } from '../ui/bits';
import { PillButton, toast, PageFrame, confirm, useLoad } from 'maia-ui';

/** Tidy: reports only. Disk space, duplicates, flagged takes, stale items, per-project checklists, and the optional file index. */
export default function Tidy() {
  const { data, loading, reload } = useLoad(() => get('/api/tidy'));
  const ky = useLoad(() => get('/api/file-index'));
  const [out, setOut] = useState<{ tool: string; text: string } | null>(null);
  const call = async (tool: string, args: object = {}) => {
    const action = ky.data?.actions?.includes(tool);
    if (action && !(await confirm({ title: `Run ${tool}?`, body: 'This is a file-index action. Measure first, then safe items, and “ask” items only with your yes. The index keeps an undo.', ok: 'Run' }))) return;
    try { const r = await post('/api/file-index/call', { tool, args, confirmed: action }); setOut({ tool, text: r.text ?? JSON.stringify(r, null, 1) }); } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <PageFrame title="Tidy" line="What takes space and what has gone stale. Nothing here deletes: it reports, and any move goes through the project’s own tools or the file index, one item at a time."
      actions={<PillButton onClick={() => { get('/api/tidy?fresh=1').then(reload); }}>Measure again</PillButton>}>
      {loading && <Empty>Measuring (a few seconds)…</Empty>}
      {data && <>
        <div className="grid" style={{ marginBottom: 14 }}>
          {data.disks.map((d: { path: string; free: number; pct: number }) => (
            <div key={d.path} className="card"><div className="stat" style={{ color: d.pct > 0.9 ? '#ffc97a' : undefined }}>{bytes(d.free)} free<small>{d.path} · {Math.round(d.pct * 100)}% used</small></div></div>
          ))}
          <div className="card"><div className="stat">{bytes(data.dupeWasted)}<small>in {data.dupeCount} duplicate files (same audio, different copies)</small></div></div>
        </div>
        <div className="cols">
          <div className="card"><h3>Folders</h3><table className="table"><thead><tr><th>Folder</th><th>Files</th><th>Size</th><th>On disk</th></tr></thead><tbody>
            {data.folders.map((f: { folder: string; files: number; apparent: number; real: number }) => <tr key={f.folder}><td>{f.folder}</td><td>{f.files}</td><td>{bytes(f.apparent)}</td><td>{bytes(f.real)}</td></tr>)}
          </tbody></table><p className="faint" style={{ fontSize: 12 }}>“On disk” counts hard-linked copies once.</p></div>
          <div className="card"><h3>Flagged takes</h3>{data.flagged.slice(0, 20).map((f: { ref: string; flag: string; detail: string }) => <p key={f.ref} className="dim" style={{ margin: '2px 0', fontSize: 12.5 }}><b>{f.flag}</b> {f.ref.split('/').pop()} <span className="faint">{f.detail}</span></p>)}{!data.flagged.length && <Empty>None.</Empty>}</div>
          <div className="card"><h3>Largest duplicates</h3>{data.dupes.slice(0, 12).map((d: { files: string[]; wasted: number }) => <div key={d.files[0]} style={{ marginBottom: 6 }}><small className="faint">{bytes(d.wasted)}</small>{d.files.map((f) => <div key={f} className="mono dim" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f}</div>)}</div>)}</div>
          <div className="card"><h3>Project checklists</h3>{data.checklists.map((c: { path: string; name: string; items: { key: string; ok: boolean; text: string }[] }) => (
            <div key={c.path} style={{ marginBottom: 8 }}><b style={{ fontSize: 13 }}>{c.name}</b>{c.items.filter((i) => !i.ok).map((i) => <div key={i.key} className="dim" style={{ fontSize: 12.5 }}>· {i.text}</div>)}</div>))}</div>
          <div className="card"><h3>Live projects outside this one</h3>{data.liveProjects.length ? data.liveProjects.slice(0, 20).map((l: { path: string; sets: number; recorded: number; size: number }) => <p key={l.path} className="dim" style={{ margin: '2px 0', fontSize: 12.5 }}>{l.path.split('/').pop()} <span className="faint">{l.sets} sets · {bytes(l.size)} · recorded {bytes(l.recorded)}</span></p>) : <Empty>Add your Live projects folder in Setup to see them.</Empty>}</div>
        </div>
      </>}
      <div className="card stack" style={{ marginTop: 14 }}>
        <h3>File index</h3>
        {ky.data && !ky.data.available ? <p className="dim">No file index is set up. It’s optional: a project plugin can name one.</p> : <>
          <div className="row">{(ky.data?.quick ?? []).map((t: string) => <PillButton key={t} size="sm" onClick={() => call(t)}>{t.replace(/^[a-z]+_/, '').replace(/_/g, ' ')}</PillButton>)}</div>
          {out && <pre className="mono" style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto', margin: 0 }}>{out.text}</pre>}
        </>}
      </div>
    </PageFrame>
  );
}
