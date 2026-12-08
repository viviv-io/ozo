import BRAND from '../../brand.json';
import '../flavour';
import { get } from '../api';
import { routeIndex } from '../routeIndex';
import { Glyph } from '../ui/glyphs';
import { MARK } from '../brand';
import { useLoad } from 'maia-ui';

const GROUP: Record<string, string> = { find: 'Find', revive: 'Bring back', make: 'Make' };

export default function Home() {
  const { data } = useLoad(() => get('/api/overview'));
  return (
    <section className="page-frame">
      <img className="home-mark" src={MARK.display} alt={BRAND.name} height={44} />
      <p className="faint">{BRAND.name} · {BRAND.tagline}</p>
      <p className="mission">{BRAND.mission}</p>
      <div className="verbs">
        {BRAND.verbs.map((v) => (
          <div key={v.id} className="card verb">
            <h2>{v.title}</h2>
            <p className="dim" style={{ marginTop: 0 }}>{v.line}</p>
            {routeIndex.list.filter((r) => r.group === GROUP[v.id]).map((r) => (
              <a key={r.path} className="tool" href={`#${r.path}`}><Glyph name={r.glyph} size={16} /><span>{r.title}{r.soon && <span className="faint"> · {r.soon}</span>}<small>{r.line}</small></span></a>
            ))}
          </div>
        ))}
      </div>
      {data && (
        <div className="grid">
          <div className="card"><div className="stat">{data.review.waiting}<small>waiting in Review {__OZO_AI__ ? `(${data.review.suggested} with a suggestion)` : ''}</small></div></div>
          <div className="card"><div className="stat">{data.staging.waiting}<small>waiting in Staging, {data.pool.total} in the Pool</small></div></div>
          <div className="card"><div className="stat">{data.longform}<small>long-form recordings found</small></div></div>
          <div className="card"><div className="stat">{data.projects.total}<small>projects, {data.ideas.open} open ideas</small></div></div>
        </div>
      )}
      <div className="card" style={{ marginTop: 14 }}>
        <h3>House</h3>
        {routeIndex.list.filter((r) => r.group === 'Start' || r.group === 'House').map((r) => <a key={r.path} className="link" style={{ marginRight: 16 }} href={`#${r.path}`}><Glyph name={r.glyph} />{r.title}</a>)}
        <p className="faint" style={{ marginBottom: 0 }}>Press ⌘K to search everything (fetef): every tool, command, sound, doc and server. Right-click any sound for its actions.</p>
      </div>
    </section>
  );
}
