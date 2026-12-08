import { useState } from 'react';
import { get } from '../api';
import { useRoute } from '../router';
import { Empty } from '../ui/bits';
import { Markdown, outline } from '../ui/markdown';
import { PageFrame, useLoad } from 'maia-ui';

interface Doc { slug: string; title: string; group: string; file: string }
interface Merge { hash: string; date: string; subject: string; branch: string; files: { status: string; path: string }[] }

/** The project's docs, its agent guides, and a History page from git (merges into main, with their files). */
export default function Docs() {
  const { qs } = useRoute();
  const d = qs.get('d') ?? 'index';
  const list = useLoad(() => get<Doc[]>('/api/docs'));
  const doc = useLoad<{ history?: Merge[]; body?: string }>(() => (d === '_history' ? get<Merge[]>('/api/docs/history').then((h) => ({ history: h })) : get<Doc & { body: string }>(`/api/docs/read?slug=${encodeURIComponent(d)}`)), [d]);
  const [q, setQ] = useState('');
  const hits = useLoad(() => (q.length > 1 ? get<{ slug: string; title: string; heading: string; line: string }[]>(`/api/docs/search?q=${encodeURIComponent(q)}`) : Promise.resolve([])), [q]);
  const body = (doc.data as { body?: string } | null)?.body ?? '';
  const history = (doc.data as { history?: Merge[] } | null)?.history;
  const link = (slug: string, title: string) => <a key={slug} href={`#/docs?d=${slug}`} className={slug === d ? 'on' : ''}>{title}</a>;
  return (
    <PageFrame title="Docs" line="The project’s Docs folder, its agent guides, and the merge history.">
      <div className="docs">
        <nav>
          <input className="inp" aria-label="Search docs" placeholder="Search docs" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 8 }} />
          {q.length > 1 ? (hits.data ?? []).map((h, i) => <a key={i} href={`#/docs?d=${h.slug}`} onClick={() => setQ('')}><b style={{ fontSize: 12 }}>{h.title} · {h.heading}</b><br /><small className="faint">{h.line}</small></a>)
            : <>
              {list.data?.filter((x) => x.group === 'docs').map((x) => link(x.slug, x.title))}
              {link('_history', 'History (git)')}
              <div className="rail-head" style={{ marginTop: 10 }}>Agents</div>
              {list.data?.filter((x) => x.group === 'agents').map((x) => link(x.slug, x.title))}
            </>}
        </nav>
        <article className="card">
          {doc.error && <Empty>{doc.error}</Empty>}
          {body && <Markdown text={body} />}
          {history && <div className="md"><h1>History</h1><p className="dim">Merges into main, newest first (<code>git log --first-parent --merges main</code>).</p>
            {history.map((m) => <details key={m.hash}><summary><code>{m.hash}</code> {m.date.slice(0, 16).replace('T', ' ')} · <b>{m.branch}</b> {m.subject}</summary>
              <ul>{m.files.map((f) => <li key={f.path} className="mono">{f.status} {f.path}</li>)}</ul></details>)}</div>}
        </article>
        <aside>{body && <><div className="rail-head">On this page</div>{outline(body).map((h) => <a key={h.id} className={h.level === 3 ? 'h3' : ''} href={`#/docs?d=${d}`} onClick={(e) => { e.preventDefault(); document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth' }); }}>{h.title}</a>)}</>}</aside>
      </div>
    </PageFrame>
  );
}
