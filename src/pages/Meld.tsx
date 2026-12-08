import { useEffect, useMemo, useState } from 'react';
import { bus } from '../../modules/audio';
import { emit, get, post } from '../api';
import { useRoute } from '../router';
import { Empty, Play } from '../ui/bits';
import { Checkbox, Param as ParamControl, PillButton, PrimaryButton, Select, Stepper, TextButton, toast, PageFrame, useLoad } from 'maia-ui';

interface Param { name: string; label: string; type: 'float' | 'int' | 'bool' | 'choice' | 'list'; default: unknown; description: string; min?: number; max?: number; step?: number; unit?: string; options?: string[] }
interface Algo { mode: 'smear' | 'meld'; label: string; description: string; inputs?: [number, number]; params: Param[] }
interface Spec { algorithms: Record<string, Algo> }

/** Smear one sound or meld two to four, over Staging/meld.py: previews in seconds, renders into Glitch Review/Smears. */
export default function Meld() {
  const { qs } = useRoute();
  const [files, setFiles] = useState<string[]>(qs.getAll('f'));
  const spec = useLoad(() => get<Spec>('/api/meld/spec'));
  const mode = files.length > 1 ? 'meld' : 'smear';
  const algos = useMemo(() => Object.entries(spec.data?.algorithms ?? {}).filter(([, a]) => a.mode === mode), [spec.data, mode]);
  const [algo, setAlgo] = useState(''), [params, setParams] = useState<Record<string, unknown>>({});
  const [seed, setSeed] = useState(37), [start, setStart] = useState(0), [preview, setPreview] = useState(6), [match, setMatch] = useState('off');
  const [busy, setBusy] = useState(false), [last, setLast] = useState<{ url: string; seconds: number; inputs: { bpm: number; key: string }[] } | null>(null);
  const [name, setName] = useState('');
  useEffect(() => { if (algos.length && !algos.some(([k]) => k === algo)) setAlgo(algos[0][0]); }, [algos]);
  const a = spec.data?.algorithms[algo];
  useEffect(() => { if (a) setParams(Object.fromEntries(a.params.map((p) => [p.name, p.default]))); }, [algo]);
  const body = { files, algo, params, seed, start, match };
  const doPreview = async () => {
    setBusy(true);
    try { const r = await post('/api/meld/preview', { ...body, preview }); setLast(r); bus.play(r.url, `Preview: ${a?.label}`); }
    catch (e) { toast((e as Error).message, 'error'); }
    setBusy(false);
  };
  const render = async () => { try { emit({ type: 'job', job: await post('/api/meld/render', { ...body, name }) }); } catch (e) { toast((e as Error).message, 'error'); } };
  const pick = useLoad(() => get<{ sounds: { path: string; name: string }[] }>('/api/sounds?sources=review,staging,pool'));
  const [find, setFind] = useState('');
  return (
    <PageFrame title="Smear and meld" line="Pick one sound to smear or two to four to meld. Preview a few seconds, then render the whole thing for review. Right-click any sound anywhere and choose Smear, or press ⇧⌘S while it plays.">
      <div className="cols">
        <div className="card stack">
          <h3>Sounds ({files.length}/4)</h3>
          {files.map((f) => <div key={f} className="row"><Play path={f} /><span className="mono" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.split('/').pop()}</span><TextButton aria-label={`Remove ${f.split('/').pop()}`} onClick={() => setFiles(files.filter((x) => x !== f))}>Remove</TextButton></div>)}
          {files.length < 4 && <>
            <input className="inp" aria-label="Find a sound to add" placeholder="Find a sound to add" value={find} onChange={(e) => setFind(e.target.value)} />
            {find && <div className="stack" style={{ maxHeight: 200, overflowY: 'auto' }}>{(pick.data?.sounds ?? []).filter((s) => s.name.toLowerCase().includes(find.toLowerCase())).slice(0, 30).map((s) => (
              <TextButton key={s.path} onClick={() => { setFiles([...files, s.path]); setFind(''); }}>+ {s.name}</TextButton>))}</div>}
          </>}
          {last && <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Last preview: {last.seconds.toFixed(1)} s. Inputs: {last.inputs.map((i) => `${i.bpm ? Math.round(i.bpm) + ' bpm' : '?'} ${i.key ?? ''}`).join(', ')}</p>}
        </div>
        <div className="card stack">
          {!spec.data ? <Empty>{spec.error || 'Loading the algorithms…'}</Empty> : <>
            <Select label={`Algorithm (${mode})`} layout="stack" value={algo} onChange={setAlgo} options={algos.map(([k, x]) => ({ value: k, label: x.label }))} />
            {a && <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>{a.description}</p>}
            {a?.params.map((p) => <Control key={p.name} p={p} value={params[p.name]} set={(v) => setParams({ ...params, [p.name]: v })} />)}
            <div className="row">
              <Stepper label="Seed" value={seed} onChange={setSeed} />
              <Stepper label="Start" unit="s" value={start} min={0} onChange={setStart} />
              <Stepper label="Preview" unit="s" value={preview} min={1} max={30} onChange={setPreview} />
              {mode === 'meld' && <Select label="Match tempo" layout="stack" value={match} onChange={setMatch} options={['off', 'tape', 'stretch'].map((x) => ({ value: x, label: x }))} />}
            </div>
            <div className="row">
              <PrimaryButton disabled={!files.length || busy} onClick={doPreview}>{busy ? 'Previewing…' : 'Preview'}</PrimaryButton>
              <input className="inp" aria-label="Render name" style={{ maxWidth: 220 }} placeholder="Render name" value={name} onChange={(e) => setName(e.target.value)} />
              <PillButton disabled={!files.length || !name.trim()} onClick={render}>Render to Review</PillButton>
            </div>
          </>}
        </div>
      </div>
    </PageFrame>
  );
}

function Control({ p, value, set }: { p: Param; value: unknown; set: (v: unknown) => void }) {
  if (p.type === 'bool') return <Checkbox label={p.label} title={p.description} checked={Boolean(value)} onChange={set} />;
  if (p.type === 'choice') return <Select label={p.label} title={p.description} layout="stack" value={String(value)} onChange={set} options={(p.options ?? []).map((o) => ({ value: o, label: o }))} />;
  if (p.type === 'list') return <label className="lab" title={p.description}>{p.label}<input className="inp" value={Array.isArray(value) ? value.join(', ') : String(value ?? '')} onChange={(e) => set(e.target.value.split(',').map((x) => Number(x.trim())).filter((x) => !Number.isNaN(x)))} /></label>;
  const v = Number(value ?? p.default);
  return (
    <div title={p.description}>
      <ParamControl variant="slider" label={p.label} value={v} min={p.min ?? 0} max={p.max ?? 1} step={p.step ?? (p.type === 'int' ? 1 : 0.01)} defaultValue={p.default == null ? undefined : Number(p.default)} unit={p.unit}
        onChange={(x) => set(p.type === 'int' ? Math.round(x) : x)} />
    </div>
  );
}
