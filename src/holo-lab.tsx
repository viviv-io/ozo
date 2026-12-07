// The Holo lab: presets switchable or side by side, live sliders, JSON in and out, audio tests (a file, a review sample,
// a generated beat), interaction tests, frame times, Reduce Motion, and the shard sim on WASM or JS with its cost measured.
import '../modules/legacy/storage'; // old codename names still work (retired 6 Dec 2026)
import 'maia-ui/styles.css';
import './app.css';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { bus } from '../modules/audio';
import { HoloEngine, type HoloStats, type Nudge } from '../modules/holo/engine';
import { DEFAULT_PARAMS, HOLO_KEYS, HOLO_PRESETS, parseParams, type HoloParams } from '../modules/holo/params';
import { Checkbox, comfortMotionReduced, ControlGrid, Dropzone, Param, PillButton, Select } from 'maia-ui';

function Mini({ params, name }: { params: HoloParams; name: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const e = new HoloEngine(ref.current!, { params, scale: 0.5, signal: () => bus.read() }); return () => e.dispose(); }, [params]);
  return <div className="card" style={{ padding: 8 }}><canvas ref={ref} style={{ width: '100%', height: 150, display: 'block', borderRadius: 10 }} /><small className="dim">{name}</small></div>;
}

function Lab() {
  const ref = useRef<HTMLCanvasElement>(null);
  const eng = useRef<HoloEngine | null>(null);
  const [p, setP] = useState<HoloParams>(DEFAULT_PARAMS);
  const [stats, setStats] = useState<HoloStats | null>(null);
  const [reduce, setReduce] = useState(comfortMotionReduced());
  const [wasm, setWasm] = useState(true), [side, setSide] = useState(false), [json, setJson] = useState('');
  const [sample, setSample] = useState('');
  const [samples, setSamples] = useState<{ path: string; file: string }[]>([]);
  const [hist, setHist] = useState<{ wasm: number[]; js: number[] }>({ wasm: [], js: [] });
  useEffect(() => {
    const e = new HoloEngine(ref.current!, { params: p, signal: () => bus.read() });
    eng.current = e;
    const move = (ev: PointerEvent) => e.pointerAt(ev.clientX, ev.clientY);
    ref.current!.addEventListener('pointermove', move);
    ref.current!.addEventListener('click', (ev) => e.click(ev.clientX, ev.clientY));
    const t = setInterval(() => { setStats({ ...e.stats }); if (e.stats.sim !== 'none') setHist((h) => ({ ...h, [e.stats.sim]: [...h[e.stats.sim as 'wasm' | 'js'].slice(-60), e.stats.simMs] })); }, 500);
    fetch('/api/review').then((r) => r.json()).then((b: { items: { path: string; file: string }[] }[]) => setSamples(b.flatMap((x) => x.items).slice(0, 30))).catch(() => {});
    return () => { clearInterval(t); e.dispose(); };
  }, []);
  useEffect(() => { eng.current?.setReducedMotion(reduce); }, [reduce]);
  useEffect(() => { eng.current?.setWasm(wasm); }, [wasm]);
  const set = (n: HoloParams, sec = 0.15) => { setP(n); eng.current?.setParams(n, sec); };
  const avg = (a: number[]) => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(3) : '—');
  const onDrop = (e: React.DragEvent) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) bus.play(URL.createObjectURL(f), f.name); };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 360px', height: '100vh' }} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <div style={{ position: 'relative' }}>
        <canvas ref={ref} style={{ width: '100%', height: '100%', display: side ? 'none' : 'block' }} />
        {side && <div className="grid" style={{ padding: 16, gridTemplateColumns: 'repeat(auto-fill, minmax(280px,1fr))' }}>{HOLO_PRESETS.map((x) => <Mini key={x.id} params={x.params} name={x.name} />)}</div>}
        {stats && <div className="mono" style={{ position: 'absolute', left: 12, bottom: 12, background: 'var(--glass-strong)', padding: '6px 10px', borderRadius: 10 }}>
          {stats.fps} fps · {stats.frameMs.toFixed(2)} ms/frame · sim {stats.sim} {stats.simMs.toFixed(3)} ms · {stats.shards} shards · {(stats.pixels / 1e6).toFixed(2)} MP{stats.idle ? ' · idle (30 fps)' : ''}
        </div>}
      </div>
      <aside className="stack" style={{ overflowY: 'auto', padding: 14, background: 'var(--glass-strong)', borderLeft: '1px solid var(--hairline-soft)' }}>
        <h3 style={{ margin: 0 }}>Holo lab</h3>
        <div className="row">{HOLO_PRESETS.map((x) => <PillButton key={x.id} size="sm" title={x.note} onClick={() => set(x.params, 1.2)}>{x.name}</PillButton>)}</div>
        <Checkbox label="Presets side by side" checked={side} onChange={setSide} />
        <Checkbox label="Reduce Motion" checked={reduce} onChange={setReduce} />
        <Checkbox label="Shard sim on WASM (off: the JS twin)" checked={wasm} onChange={setWasm} />
        <p className="mono faint" style={{ margin: 0 }}>sim ms avg · wasm {avg(hist.wasm)} ({hist.wasm.length}) · js {avg(hist.js)} ({hist.js.length})</p>
        <b>Audio</b>
        <Dropzone label="Play an audio file" accept="audio/*" hint="Or drop one anywhere on the page." onFiles={([f]) => { if (f) bus.play(URL.createObjectURL(f), f.name); }} />
        <div className="row">
          <PillButton size="sm" onClick={() => bus.startBeat(140)}>Test beat 140</PillButton>
          <PillButton size="sm" onClick={() => bus.pause()}>Stop</PillButton>
        </div>
        <Select label="Sample" layout="stack" value={sample} onChange={(v) => { setSample(v); if (v) bus.play(`/api/audio?p=${encodeURIComponent('Staging/Glitch Review/' + v)}`, v); }}
          options={[{ value: '', label: 'A Glitch Review sample…' }, ...samples.map((s) => ({ value: s.path, label: s.file }))]} />
        <b>Interactions</b>
        <div className="row">{(['nav', 'hover', 'keep', 'discard', 'longer', 'run', 'done', 'error'] as Nudge[]).map((n) => <PillButton key={n} size="sm" onClick={() => eng.current?.nudge(n)}>{n}</PillButton>)}
          <PillButton size="sm" onClick={() => eng.current?.greet()}>greet</PillButton></div>
        <small className="faint">Click the field for a ripple; move the pointer to lean it.</small>
        <b>Parameters</b>
        <ControlGrid columns="auto" minColumn={220} storageKey="ozo.holo.lab">
          {HOLO_KEYS.map((k) => <Param key={k.key} label={k.label} value={Number(p[k.key])} min={k.min} max={k.max} step={k.step} defaultValue={Number(DEFAULT_PARAMS[k.key])} format={(v) => v.toFixed(2)} onChange={(v) => set({ ...p, [k.key]: v })} />)}
        </ControlGrid>
        <b>JSON</b>
        <div className="row"><PillButton size="sm" onClick={() => { const t = JSON.stringify(p, null, 1); setJson(t); navigator.clipboard?.writeText(t); }}>Copy</PillButton>
          <PillButton size="sm" onClick={() => { try { set(parseParams(json), 0.8); } catch (e) { alert((e as Error).message); } }}>Apply pasted</PillButton>
          <PillButton size="sm" onClick={() => fetch('/api/holo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ params: p }) })}>Save as background</PillButton></div>
        <textarea className="inp" aria-label="Parameters JSON" rows={8} value={json} onChange={(e) => setJson(e.target.value)} placeholder="Paste parameters here" />
      </aside>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<StrictMode><Lab /></StrictMode>);
