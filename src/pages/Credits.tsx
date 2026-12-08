import { useState } from 'react';
import { get, post } from '../api';
import { Empty, Play } from '../ui/bits';
import { PillButton, Select, toast, PageFrame, useLoad } from 'maia-ui';
import { OPEN_SOURCE } from '../../modules/credits/openSource';

interface Credit { library: string; maker: string; own: boolean; rights: string; file: string; line: string; marked?: boolean }
const RIGHTS = ['yours', 'licensed for use', 'shareable', 'unknown'];

/** Credits and rights on real material: the waiting staging sounds and the pool, or any path you paste. */
export default function Credits() {
  const { data } = useLoad(() => get<{ sounds: { path: string; name: string; pool: string }[] }>('/api/sounds?sources=pool,staging'));
  const [path, setPath] = useState('');
  const [credits, setCredits] = useState<Record<string, Credit>>({});
  const [n, setN] = useState(40);
  const list = (data?.sounds ?? []).slice(0, n);
  const check = async (paths: string[]) => { try { setCredits({ ...credits, ...(await post('/api/credits', { paths })) }); } catch (e) { toast((e as Error).message, 'error'); } };
  const mark = async (p: string, r: string) => { await post('/api/rights', { path: p, rights: r }); await check([p]); toast(`Marked ${r}`); };
  return (
    <PageFrame title="Credits and rights" line="Who made each sound (Staging/credits.py reads the catalogs) and what you may do with it. Your own marks win and are kept in Staging/rights.json."
      actions={<PillButton onClick={() => check(list.map((s) => s.path))}>Check these {list.length}</PillButton>}>
      <div className="card row" style={{ marginBottom: 14 }}>
        <input className="inp" aria-label="Sound path" style={{ flex: 1 }} placeholder="Any path in the project, e.g. Staging/Sounds/stg-0001 …wav" value={path} onChange={(e) => setPath(e.target.value)} />
        <PillButton disabled={!path} onClick={() => check([path])}>Credit</PillButton>
      </div>
      {path && credits[path] && <div className="card" style={{ marginBottom: 14 }}><b>{credits[path].line}</b></div>}
      <div className="card" style={{ marginBottom: 14 }}>
        <b>Open-source code in ozo's engines</b>
        <table className="table"><thead><tr><th>Engines</th><th>Code</th><th>Author</th><th>Licence</th><th>Source</th></tr></thead><tbody>
          {OPEN_SOURCE.map((c) => (
            <tr key={c.id}><td className="name">{c.usedBy.join(', ')}</td><td className="dim">{c.credit}</td><td className="dim">{c.author}</td>
              <td>{c.licence}</td><td className="faint mono">{c.url}{c.site ? ` · ${c.site}` : ''}</td></tr>))}
        </tbody></table>
      </div>
      {!data ? <Empty>Loading…</Empty> : (
        <div className="scroll"><table className="table"><thead><tr><th /><th>Sound</th><th>Library</th><th>Maker</th><th>Rights</th><th>Mark</th></tr></thead><tbody>
          {list.map((s) => { const c = credits[s.path]; return (
            <tr key={s.path}><td><Play path={s.path} title={s.name} /></td><td className="name">{s.name}</td>
              <td className="dim">{c?.library ?? '…'}</td><td className="dim">{c?.maker}</td><td>{c ? <>{c.rights}{c.marked && <span className="faint"> (yours)</span>}</> : ''}</td>
              <td><Select label={`Mark the rights of ${s.name}`} layout="bare" value={c?.marked ? c.rights : ''} onChange={(v) => mark(s.path, v || 'unknown')} options={[{ value: '', label: '—' }, ...RIGHTS.map((r) => ({ value: r, label: r }))]} /></td></tr>); })}
        </tbody></table>
        {(data.sounds.length > n) && <PillButton size="sm" style={{ margin: 10 }} onClick={() => setN(n + 40)}>More</PillButton>}</div>
      )}
    </PageFrame>
  );
}
