import { useEffect, useState } from 'react';
import { useRoute } from '../router';
import { emit, get, post } from '../api';
import { Empty, Play } from '../ui/bits';
import { contextProps } from '../ui/contextMenu';
import { Badge, PickList, PillButton, PrimaryButton, TextButton, toast, PageFrame, useLoad } from 'maia-ui';

interface Sample { file: string; origin: string; library: string; pack: string; maker: string; own: boolean; rights?: string }
interface Prov { song: string; made: string; ai_models: { model: string; role: string }[]; scripts: { path: string; commit: string }[]; renders: { file: string; renderer: string }[]; samples: Sample[]; samples_by_origin: Record<string, number>; rights_summary: Record<string, number>; notes?: string[] }
interface Section { name: string; bars: number; start: number }
interface Track { id: string; label: string; role: string; pinned: boolean; sound: string | null; credit: string }
interface Song { name: string; path: string; modified: number; sets: string[]; stems: string[]; previews: string[]; spec: string | null; provenance: Prov | null;
  sections: Section[]; tracks: Track[]; history: { at: string; what: string }[]; critique: { crowded?: { bar: number; len?: number; why?: string }[]; out_of_key?: { bar: number; len?: number; why?: string; track?: string }[]; scale?: string; flags?: { kind: string; bars: string; detail: string; suggest: string }[]; summary?: { key_in_scale?: number } } | null; scale?: string; versions: string[]; remixes: string[]; key?: string; bpm?: number }

/** Song flow: songs from the songflow CLI (Tools/songflow), their previews, stems and provenance with credits. */
export default function Songs() {
  const { qs } = useRoute();
  const { data, reload } = useLoad(() => get<{ songflow: boolean; verbs: string[]; songs: Song[] }>('/api/songs'));
  const [seeds, setSeeds] = useState<string[]>(qs.getAll('seed'));
  const [seedCredits, setSeedCredits] = useState<Record<string, { line: string; rights: string }>>({});
  const [seedKeys, setSeedKeys] = useState<Record<string, { key: string; key_from: string; bpm: number | null; confidence?: number }>>({});
  useEffect(() => {
    if (!seeds.length) return;
    post('/api/credits', { paths: seeds }).then(setSeedCredits).catch(() => {});
    post<{ files?: { path: string; key: string; key_from: string; bpm: number | null; key_confidence?: number }[] }>('/api/meld/info', { files: seeds })
      .then((r) => setSeedKeys(Object.fromEntries((r.files ?? []).map((f, i) => [seeds[i], { ...f, confidence: f.key_confidence }])))).catch(() => {});
  }, [seeds.join('|')]);
  const has = (v: string) => data?.verbs.includes(v);
  const [sel, setSel] = useState(''), [title, setTitle] = useState(''), [bpm, setBpm] = useState('140'), [key, setKey] = useState('F#m'), [mood, setMood] = useState('');
  const song = data?.songs.find((s) => s.name === sel);
  const flow = async (verb: string, args: string[]) => {
    try { const j = await post('/api/songflow', { verb, args, ...(verb === 'new' && seeds.length ? { seeds } : {}) }); emit({ type: 'job', job: j }); setTimeout(reload, 4000); } catch (e) { toast((e as Error).message, 'error'); }
  };
  const menu = (s: Song) => contextProps(() => [{ items: [
    { id: 'build', label: 'Build (Live Set, Stems, Preview)', run: () => flow('build', [s.path]) },
    { id: 'mix', label: 'New Mix From Stems', run: () => flow('mix', [s.path]) },
    { id: 'export', label: 'Export to Live (Collect All)', run: () => flow('export', [s.path]) },
    { id: 'prov', label: 'Open Provenance', run: () => setSel(s.name) },
    { id: 'mixer', label: 'Open in Mixer', run: () => { location.hash = `/mixer?song=${encodeURIComponent(s.name)}`; } },
    { id: 'finder', label: 'Show in Finder', run: () => post('/api/reveal', { path: s.path }) },
  ] }], s.name);
  return (
    <PageFrame title="Song flow" line="Songs made with songflow: start one from a few words, build it into a Live set with stems and a preview, and see every source it used and its rights.">
      {data && !data.songflow && <Empty>songflow isn’t in this project yet.</Empty>}
      <div className="card row" style={{ marginBottom: 14 }}>
        <input className="inp" style={{ maxWidth: 240 }} placeholder="New song title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input className="inp" style={{ width: 70 }} value={bpm} onChange={(e) => setBpm(e.target.value)} aria-label="BPM" />
        <input className="inp" style={{ width: 70 }} value={key} onChange={(e) => setKey(e.target.value)} aria-label="Key" />
        <input className="inp" style={{ maxWidth: 220 }} placeholder="Mood (optional)" value={mood} onChange={(e) => setMood(e.target.value)} />
        <PrimaryButton disabled={!title.trim() || !data?.songflow} onClick={() => flow('new', [title.trim(), '--bpm', bpm, '--key', key, ...(mood ? ['--mood', mood] : [])])}>Start song</PrimaryButton>
      </div>
      {seeds.length > 0 && <div className="card stack" style={{ marginBottom: 14 }}>
        <h3>Seeds ({seeds.length}) <span className="faint" style={{ fontWeight: 400 }}>the sounds this song starts from; songflow keeps them pinned</span></h3>
        {seeds.map((p) => <div key={p} className="row"><Play path={p} /><span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.split('/').pop()}</span>
          <small className="dim" style={{ width: 150 }} title="Measured key (where it came from)">{seedKeys[p] ? `${seedKeys[p].key || 'key ?'}${seedKeys[p].key_from ? ` (${seedKeys[p].key_from}${seedKeys[p].confidence != null ? ` ${Math.round(seedKeys[p].confidence! * 100)}%` : ''})` : ''}${seedKeys[p].bpm ? ` · ${Math.round(seedKeys[p].bpm!)} bpm` : ''}` : '…'}</small>
          <small className="faint" style={{ maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={seedCredits[p]?.line}>{seedCredits[p]?.rights ?? '…'}</small>
          <TextButton aria-label={`Remove ${p.split('/').pop()}`} onClick={() => setSeeds(seeds.filter((x) => x !== p))}>Remove</TextButton></div>)}
        <p className="faint" style={{ margin: 0, fontSize: 12 }}>Swap a seed by removing it and right-clicking another sound in the Library (Start a Song From This adds to the list when you come back with it selected).</p>
      </div>}
      <div className="cols" style={{ gridTemplateColumns: '320px minmax(0,1fr)' }}>
        <div className="card stack">
          {/* A list of songs to pick: maia-ui PickList rows (gently rounded, not pill buttons; 7 Dec 2026). */}
          {data && data.songs.length > 0 && <PickList label="Songs" value={sel} onPick={setSel}
            onItemContextMenu={(id, e) => { const s = data.songs.find((x) => x.name === id); if (s) menu(s).onContextMenu(e); }}
            items={data.songs.map((s) => ({ id: s.name, label: s.name, meta: s.provenance ? 'credited' : s.spec ? 'spec' : undefined }))} />}
          {data && !data.songs.length && <Empty>No songs yet.</Empty>}
        </div>
        <div className="stack">
          {!song && <Empty>Pick a song. Right-click one to build, mix or export it.</Empty>}
          {song && <>
            <div className="card stack" {...menu(song)}>
              <h3>{song.name}</h3>
              {song.previews.map((p) => <div key={p} className="row"><Play path={p} title={p.split('/').pop()} /><span className="dim">{p.split('/').pop()}</span></div>)}
              <div className="row">
                <PillButton size="sm" onClick={() => flow('build', [song.path])}>Build</PillButton>
                <PillButton size="sm" onClick={() => flow('mix', [song.path])}>Mix</PillButton>
                <PillButton size="sm" onClick={() => flow('export', [song.path])}>Export to Live</PillButton>
                <a className="outline-pill btn-sm" href={`#/mixer?song=${encodeURIComponent(song.name)}`}>Mixer ({song.stems.length} stems)</a>
              </div>
            </div>
            {song.sections.length > 0 && <Timeline song={song} refine={has('refine') ? (args) => flow('refine', [song.path, ...args]) : null} critique={has('critique') ? () => flow('critique', [song.path]) : null} />}
            {(song.versions.length > 0 || song.remixes.length > 0) && <div className="card stack">
              <h3>Versions</h3>
              <div className="row">{song.versions.map((v) => { const n = v.split(' ')[0]; return (
                <PillButton key={v} size="sm" disabled={!has('restore') && !has('refine')} title={has('restore') ? `Go back to version ${n}` : 'songflow can’t restore versions yet'}
                  onClick={() => (has('restore') ? flow('restore', [song.path, n]) : flow('refine', [song.path, '--restore', n]))}>v{Number(n)}</PillButton>); })}</div>
              {song.remixes.map((r) => { const wav = `${song.path}/remixes/${r}/${song.name} (remix ${r.split(' ')[0]}) (preview).wav`; return <div key={r} className="row"><Play path={wav} title={r} /><span className="dim">remix {r}</span></div>; })}
            </div>}
            {song.provenance ? <Provenance p={song.provenance} /> : <div className="card"><p className="dim" style={{ margin: 0 }}>No provenance.json yet: build the song to write it.</p></div>}
          </>}
        </div>
      </div>
    </PageFrame>
  );
}

function Provenance({ p }: { p: Prov }) {
  const packs = [...new Set(p.samples.filter((s) => !s.own).map((s) => `${s.library}${s.pack ? `: ${s.pack}` : ''}${s.maker && s.maker !== s.library ? ` (${s.maker})` : ''}`))];
  return (
    <div className="card stack">
      <h3>Provenance</h3>
      <div className="row">{Object.entries(p.rights_summary ?? {}).map(([k, v]) => <Badge key={k}>{k}: {v}</Badge>)}</div>
      <div><b>Packs to credit</b><ul style={{ margin: '4px 0' }}>{packs.map((x) => <li key={x} className="dim">{x}</li>)}{!packs.length && <li className="dim">None: everything is yours.</li>}</ul></div>
      <div><b>Samples</b><table className="table"><tbody>{p.samples.map((s) => <tr key={s.file}><td className="name">{s.file.split('/').pop()}</td><td className="dim">{s.origin}</td><td className="dim">{s.rights ?? (s.own ? 'yours' : '')}</td></tr>)}</tbody></table></div>
      <div><b>Models</b>{p.ai_models.map((m) => <p key={m.model} className="dim" style={{ margin: '2px 0', fontSize: 13 }}>{m.model}: {m.role}</p>)}</div>
      <div><b>Renders</b>{p.renders.map((r) => <p key={r.file} className="dim" style={{ margin: '2px 0', fontSize: 13 }}>{r.file}: {r.renderer}</p>)}</div>
      <div className="faint" style={{ fontSize: 12 }}>Made {p.made} · scripts: {p.scripts.map((s) => s.path.split('/').pop()).join(', ')}</div>
    </div>
  );
}

const ROLE_COLORS = ['#8fb3ff', '#c79bff', '#7fe0d0', '#ffc97a', '#ff9fb8', '#b8c4a8'];
/** The arrangement as a strip of sections, the critique's crowded bars marked on it. Right-click a section to refine it. */
function Timeline({ song, refine, critique }: { song: Song; refine: ((args: string[]) => void) | null; critique: (() => void) | null }) {
  const total = Math.max(1, ...song.sections.map((s) => s.start + s.bars));
  const crowded = song.critique?.crowded ?? [];
  const offKey = song.critique?.out_of_key ?? [];
  const menu = (s: Section) => contextProps(() => refine ? [
    { items: [
      { id: 'keep', label: 'Keep This Section', run: () => refine(['--section', s.name, '--keep']) },
      { id: 'regen', label: 'Regenerate It', run: () => refine(['--section', s.name, '--regen']) },
      { id: 'thin', label: 'Thin It Out', run: () => refine(['--section', s.name, '--density', '0.6']) },
    ] },
    { title: 'Swap a role', items: song.tracks.filter((t) => !t.pinned).slice(0, 10).map((t) => ({ id: `swap-${t.id}`, label: `Swap ${t.label}`, run: () => refine(['--section', s.name, '--swap', t.role]) })) },
  ] : [{ items: [{ id: 'none', label: 'songflow can’t refine yet', disabled: true, run: () => {} }] }], s.name);
  return (
    <div className="card stack">
      <div className="row" style={{ justifyContent: 'space-between' }}><h3 style={{ margin: 0 }}>Arrangement <span className="faint" style={{ fontWeight: 400 }}>{song.key}{(() => { const sc = song.scale ?? song.critique?.scale; return sc && !String(song.key ?? '').includes(sc) && !sc.includes(String(song.key ?? '')) ? ` ${sc}` : ''; })()} · {song.bpm} bpm · {total} bars</span></h3>
        {critique && <PillButton size="sm" onClick={critique}>Critique</PillButton>}</div>
      <div style={{ position: 'relative', display: 'flex', height: 46, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--hairline-soft)' }}>
        {song.sections.map((s, i) => (
          <div key={i} {...menu(s)} title={`${s.name}: bars ${s.start + 1}–${s.start + s.bars}. Right-click to refine.`}
            style={{ width: `${(s.bars / total) * 100}%`, padding: '6px 8px', fontSize: 12, background: `color-mix(in srgb, ${ROLE_COLORS[i % ROLE_COLORS.length]} 16%, transparent)`, borderRight: '1px solid var(--hairline-soft)', cursor: 'context-menu' }}>
            {s.name}<br /><small className="faint">{s.bars} bars</small></div>
        ))}
        {crowded.map((c, i) => <span key={i} title={c.why ?? 'crowded'} style={{ position: 'absolute', top: 0, bottom: 0, left: `${(c.bar / total) * 100}%`, width: `${((c.len ?? 1) / total) * 100}%`, background: 'rgba(255,143,143,.35)', pointerEvents: 'none' }} />)}
        {offKey.map((c, i) => <span key={`k${i}`} title={`${c.track ? c.track + ': ' : ''}${c.why ?? 'out of key'}`} style={{ position: 'absolute', bottom: 0, height: 8, left: `${(c.bar / total) * 100}%`, width: `${((c.len ?? 1) / total) * 100}%`, background: '#ffc97a', opacity: 0.75, pointerEvents: 'none' }} />)}
      </div>
      {(crowded.length > 0 || offKey.length > 0) && <small className="faint">{crowded.length > 0 && 'Red: crowded bars. '}{offKey.length > 0 && 'Amber line: bars out of key.'}{song.critique?.summary?.key_in_scale != null ? ` ${Math.round(song.critique.summary.key_in_scale * 100)}% of notes in key.` : ''}</small>}
      {song.critique?.flags?.map((f, i) => <div key={i} className="dim" style={{ fontSize: 12.5 }}><b>{f.kind}</b> {f.bars && <span className="faint">{f.bars} </span>}· {f.detail} <span className="faint">→ {f.suggest}</span></div>)}
      <div className="stack" style={{ gap: 3 }}>{song.tracks.map((t) => (
        <div key={t.id} className="row" style={{ fontSize: 12.5, flexWrap: 'nowrap' }}>{t.sound ? <Play path={t.sound} title={t.label} /> : <span style={{ width: 24 }} />}<b style={{ width: 110 }}>{t.label}{t.pinned ? ' ·pin' : ''}</b><span className="faint" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.credit}>{t.credit}</span></div>
      ))}</div>
    </div>
  );
}
