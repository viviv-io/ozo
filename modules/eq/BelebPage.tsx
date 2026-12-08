// beleb, ozo's dynamic EQ: the editor (BelebEditor, bound to any BelebNode: the standalone page, a bus insert, the
// master chain) and the standalone page (default export) with demo sources and the collision hint. maia-ui controls
// only; dark only.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge, Dropzone, GlassCard, Keycap, Meter, Param, PerformanceToggle, PillButton, PrimaryButton, ResponseGraph, SectionHeading,
  Segmented, Select, Toggle, formatDb, formatHz, useComfort, type GraphCurve, type GraphLive, type GraphMark, type GraphShade, type GraphSpectrum,
} from 'maia-ui';
import { routing } from '../bus/router';
import { CaptureMount } from '../capture/Mount';
import { collisions, logSpectrum } from './analysis';
import {
  BAND_LABELS, BAND_TYPES, type Band, type BandType, type BelebState, LIMITS, MAX_BANDS, MAX_SECTIONS, MODES, MODE_LABELS, PLACEMENTS,
  PLACEMENT_LABELS, type PhaseMode, SLOPES, type Slope, bandMagnitude, defaultQ, hasGain, hasQ, hasSlope, logFreqs, makeBand, totalCurve,
} from './design';
import { type BelebNode, createBelebNode } from './node';
import { PRESETS } from './presets';
import type { BelebMeterReply } from './protocol';
import { dnbLoop, pinkNoise } from './sources';
import './eq.css';
import './register';

const FREQS = logFreqs(256, 20, 20000);
const SPEC_FREQS = logFreqs(160, 20, 20000);
const RANGE = 18;
const colour = (id: number) => `var(--track-${id % 12})`;

type Analyser = 'off' | 'post' | 'both';
const ANALYSER_OPTIONS: { value: Analyser; label: string }[] = [{ value: 'off', label: 'Off' }, { value: 'post', label: 'Post' }, { value: 'both', label: 'Pre + post' }];

/** One band's curve in dB at FREQS. */
function bandCurve(b: Band, gainDb: number, sr: number, mode: PhaseMode, scratch: Float64Array<ArrayBuffer>): Float64Array {
  const out = new Float64Array(FREQS.length);
  for (let i = 0; i < FREQS.length; i++) out[i] = 20 * Math.log10(Math.max(1e-6, bandMagnitude(b, gainDb, FREQS[i]!, sr, mode, scratch)));
  return out;
}

export interface BelebEditorProps {
  node: BelebNode;
  sampleRate: number;
  /** Other tracks' spectra for the collision hint: label and analyser, or none. */
  compare?: { label: string; analyser: AnalyserNode } | null;
  /** Heading shown above the graph. */
  title?: string;
  /** Edits an EQ that plays somewhere else (the stream; node from createStateNode): no analyser, no bypass, and no
   *  page keys (the page around it owns its keys). */
  remote?: boolean;
  /** The total curve's colour (the stream cockpit: the engine's colour). */
  color?: string;
  /** The graph's height in px (360). */
  height?: number;
}

/** The full editor for one beleb instance. */
export function BelebEditor({ node, sampleRate, compare, title = 'beleb', remote = false, color, height = 360 }: BelebEditorProps) {
  const [state, setStateRaw] = useState<BelebState>(() => node.save());
  const [sel, setSel] = useState<number | null>(state.bands[0]?.id ?? null);
  const [analyser, setAnalyser] = useState<Analyser>(remote ? 'off' : 'both');
  const [bypass, setBypass] = useState(node.bypassed);
  const { state: comfort } = useComfort();
  const perf = comfort.performance;
  const meter = useRef<BelebMeterReply | null>(null);
  const [meterTick, setMeterTick] = useState(0);
  const undo = useRef<BelebState[]>([]), redo = useRef<BelebState[]>([]);

  // Meter replies: 30 a second normally, 8 in Performance mode; React re-renders the strip 8 or 4 times a second.
  useEffect(() => {
    node.setMeterRate(perf ? 8 : 30);
    let last = 0;
    const off = node.on((m) => { meter.current = m; const now = performance.now(); if (now - last > (perf ? 250 : 125)) { last = now; setMeterTick((t) => t + 1); } });
    return () => { off(); node.setMeterRate(0); };
  }, [node, perf]);

  const commit = useCallback((next: BelebState, record = true) => {
    setStateRaw((prev) => { if (record) { undo.current.push(prev); if (undo.current.length > 100) undo.current.shift(); redo.current = []; } return next; });
  }, []);
  const gesture = useRef(false);

  const updateBand = useCallback((id: number, f: (b: Band) => Band, record = true) => {
    setStateRaw((prev) => {
      const i = prev.bands.findIndex((b) => b.id === id);
      if (i < 0) return prev;
      const nb = f(prev.bands[i]!);
      node.setBand(nb);
      if (record && !gesture.current) { undo.current.push(prev); redo.current = []; }
      const bands = prev.bands.slice(); bands[i] = nb;
      return { ...prev, bands };
    });
  }, [node]);

  const addBand = useCallback((freq: number, gain: number, type?: BandType) => {
    setStateRaw((prev) => {
      if (prev.bands.length >= MAX_BANDS) return prev;
      let id = 0; while (prev.bands.some((b) => b.id === id)) id++;
      const t = type ?? (freq < 60 ? 'lowCut' : freq > 14000 ? 'highCut' : 'bell');
      const b = { ...makeBand(id, t, Math.round(freq), hasGain(t) ? Math.round(gain * 2) / 2 : 0) };
      node.setBand(b);
      undo.current.push(prev); redo.current = [];
      setSel(id);
      return { ...prev, bands: [...prev.bands, b] };
    });
  }, [node]);

  const removeBand = useCallback((id: number) => {
    setStateRaw((prev) => { node.removeBand(id); undo.current.push(prev); redo.current = []; return { ...prev, bands: prev.bands.filter((b) => b.id !== id) }; });
    setSel(null);
  }, [node]);

  const loadState = useCallback((s: BelebState, record = true) => { node.load(s); commit(s, record); setSel(s.bands[0]?.id ?? null); }, [node, commit]);
  const step = (from: React.MutableRefObject<BelebState[]>, to: React.MutableRefObject<BelebState[]>) => {
    const s = from.current.pop();
    if (!s) return;
    setStateRaw((prev) => { to.current.push(prev); node.load(s); return s; });
  };

  const setMode = (m: PhaseMode) => { node.setMode(m); commit({ ...state, mode: m }); };
  const setAuto = (on: boolean) => { node.setAutoGain(on); commit({ ...state, autoGain: on }); };
  const setOut = (db: number) => { node.setOutDb(db); commit({ ...state, outDb: db }, false); };
  const toggleBypass = () => { const on = !node.bypassed; node.setBypass(on); setBypass(on); };

  const selected = state.bands.find((b) => b.id === sel) ?? null;

  // Static curves (recomputed only when the state changes).
  const curves = useMemo(() => {
    const scratch = new Float64Array(MAX_SECTIONS * 5);
    const per = new Map<number, Float64Array>();
    for (const b of state.bands) per.set(b.id, b.on ? bandCurve(b, b.gain, sampleRate, state.mode, scratch) : new Float64Array(FREQS.length));
    return per;
  }, [state.bands, state.mode, sampleRate]);
  const ranges = useMemo(() => {
    const scratch = new Float64Array(MAX_SECTIONS * 5);
    const r = new Map<number, Float64Array>();
    for (const b of state.bands) if (b.on && b.dyn.on && hasGain(b.type)) r.set(b.id, bandCurve(b, b.gain + b.dyn.range, sampleRate, state.mode, scratch));
    return r;
  }, [state.bands, state.mode, sampleRate]);

  // Live data for the graph (spectra, moving shades, the total curve with dynamics, collision marks).
  const buffers = useRef<{ pre: Float32Array; post: Float32Array; cmp: Float32Array; bins: Float32Array<ArrayBuffer>; cbins: Float32Array<ArrayBuffer> } | null>(null);
  const stateRef = useRef(state); stateRef.current = state;
  const live = useCallback((): GraphLive => {
    const s = stateRef.current, m = meter.current;
    const out: { spectra: GraphSpectrum[]; shades: GraphShade[]; curves: GraphCurve[]; marks: GraphMark[]; dynamic: Record<string, number> } = { spectra: [], shades: [], curves: [], marks: [], dynamic: {} };
    if (analyser !== 'off') {
      const an = node.analysers();
      const bufs = (buffers.current ??= { pre: new Float32Array(SPEC_FREQS.length), post: new Float32Array(SPEC_FREQS.length), cmp: new Float32Array(SPEC_FREQS.length), bins: new Float32Array(an.post.frequencyBinCount), cbins: new Float32Array(2048) });
      if (analyser === 'both') {
        an.pre.getFloatFrequencyData(bufs.bins);
        logSpectrum(bufs.bins, sampleRate, SPEC_FREQS, bufs.pre, 4.5);
        out.spectra.push({ freqs: SPEC_FREQS, db: bufs.pre, fill: true });
      }
      an.post.getFloatFrequencyData(bufs.bins);
      logSpectrum(bufs.bins, sampleRate, SPEC_FREQS, bufs.post, 4.5);
      out.spectra.push({ freqs: SPEC_FREQS, db: bufs.post });
      if (compare) {
        if (bufs.cbins.length !== compare.analyser.frequencyBinCount) bufs.cbins = new Float32Array(compare.analyser.frequencyBinCount);
        compare.analyser.getFloatFrequencyData(bufs.cbins);
        logSpectrum(bufs.cbins, sampleRate, SPEC_FREQS, bufs.cmp, 4.5);
        for (const c of collisions(SPEC_FREQS, bufs.post, bufs.cmp, { floor: -66 })) out.marks.push({ lo: c.lo, hi: c.hi, label: `${compare.label} masks ${formatHz(Math.sqrt(c.lo * c.hi))}` });
      }
    }
    // Dynamic bands: the travel as a shade, the curve where it is now, and the handle's tick.
    if (m) {
      let anyDyn = false;
      const dyn = new Float64Array(MAX_BANDS);
      for (const b of s.bands) {
        if (!b.on || !b.dyn.on || !hasGain(b.type)) continue;
        anyDyn = true;
        const lo = curves.get(b.id), hi = ranges.get(b.id);
        if (lo && hi) out.shades.push(b.dyn.range < 0 ? { lo: hi, hi: lo, color: colour(b.id) } : { lo, hi, color: colour(b.id) });
        dyn[b.id] = m.dyn[b.id] ?? 0;
        out.dynamic[String(b.id)] = dyn[b.id]!;
      }
      if (anyDyn) out.curves.push({ db: totalCurve(s, FREQS, sampleRate, dyn).avg, main: true });
    }
    return out;
  }, [analyser, node, sampleRate, compare, curves, ranges]);

  const staticTotal = useMemo(() => totalCurve(state, FREQS, sampleRate).avg, [state, sampleRate]);
  const hasDyn = state.bands.some((b) => b.on && b.dyn.on && hasGain(b.type));
  const graphCurves: GraphCurve[] = [
    ...state.bands.filter((b) => b.on).map((b) => ({ db: curves.get(b.id)!, color: colour(b.id), dim: b.id !== sel })),
    // With dynamic bands the live total is drawn from live(); the static one stays as a faint guide.
    { db: staticTotal, main: !hasDyn, dim: hasDyn, color },
  ];

  // Page keys (not while typing in a field; the graph handles its own keys when focused).
  useEffect(() => {
    if (remote) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.classList.contains('response-graph-canvas'))) {
        if (!(t.classList.contains('response-graph-canvas') && /^[1-9edbamzZ]$/.test(e.key))) return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.altKey) { e.preventDefault(); if (e.shiftKey) step(redo, undo); else step(undo, redo); return; }
      if (mod || e.altKey) return;
      if (/^[1-9]$/.test(e.key)) { const b = state.bands[Number(e.key) - 1]; if (b) { setSel(b.id); e.preventDefault(); } return; }
      switch (e.key) {
        case 'e': if (selected) updateBand(selected.id, (b) => ({ ...b, on: !b.on })); break;
        case 'd': if (selected && hasGain(selected.type)) updateBand(selected.id, (b) => ({ ...b, dyn: { ...b.dyn, on: !b.dyn.on } })); break;
        case 'b': toggleBypass(); break;
        case 'a': setAnalyser((a) => (a === 'off' ? 'post' : a === 'post' ? 'both' : 'off')); break;
        case 'm': setMode(MODES[(MODES.indexOf(state.mode) + 1) % MODES.length]!); break;
        default: return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const m = meter.current;
  void meterTick;
  const latencyMs = state.mode === 'linear' ? Math.round(node.latency * 1000) : 0;

  return (
    <div className="beleb" data-perf={perf ? 'on' : 'off'}>
      <GlassCard variant="panel" className="beleb-top">
        <div className="beleb-bar">
          <SectionHeading title={title} meta={`${state.bands.length} of ${MAX_BANDS} bands · ${MODE_LABELS[state.mode]}${latencyMs ? ` · ${latencyMs} ms latency` : ''}`} />
          <div className="beleb-bar-controls">
            <Select label="Preset" value="" options={[{ value: '', label: 'Presets…' }, ...PRESETS.map((p) => ({ value: p.id, label: p.name }))]}
              onChange={(id) => { const p = PRESETS.find((x) => x.id === id); if (p) loadState(structuredClone(p.state)); }} />
            <Segmented label="Phase" value={state.mode} options={MODES.map((x) => ({ value: x, label: MODE_LABELS[x] }))} onChange={setMode} />
            {remote ? null : <Segmented label="Analyser" value={analyser} options={ANALYSER_OPTIONS} onChange={setAnalyser} />}
            {remote ? null : <PillButton pressed={bypass} onClick={toggleBypass} title="Compare with the untouched sound (B)">{bypass ? 'Bypassed' : 'Bypass'}</PillButton>}
            <PerformanceToggle />
          </div>
        </div>
        <ResponseGraph
          label={`${title} response`} freqs={FREQS} height={height} range={RANGE} selected={sel} performance={perf}
          fps={remote || (analyser === 'off' && !hasDyn) ? 0 : 30}
          nodes={state.bands.map((b) => ({
            id: b.id, freq: b.freq, gain: hasGain(b.type) ? b.gain : 0, q: hasQ(b.type) ? b.q : undefined, tag: String(state.bands.indexOf(b) + 1),
            label: `Band ${state.bands.indexOf(b) + 1}, ${BAND_LABELS[b.type]}`, color: colour(b.id), off: !b.on, fixedGain: !hasGain(b.type),
          }))}
          curves={graphCurves}
          live={live}
          onSelect={(id) => setSel(id === null ? null : Number(id))}
          onGesture={(p) => { if (p === 'start') { undo.current.push(state); redo.current = []; gesture.current = true; } else gesture.current = false; }}
          onMove={(id, freq, gain) => updateBand(Number(id), (b) => ({ ...b, freq: Math.round(freq * 10) / 10, gain: hasGain(b.type) ? Math.round(gain * 10) / 10 : b.gain }))}
          onQ={(id, k) => updateBand(Number(id), (b) => (hasQ(b.type) ? { ...b, q: Math.min(LIMITS.q[1], Math.max(LIMITS.q[0], b.q * k)) } : b), !gesture.current)}
          onAdd={(freq, gain) => addBand(freq, gain)}
          onToggle={(id) => updateBand(Number(id), (b) => ({ ...b, on: !b.on }))}
          onRemove={(id) => removeBand(Number(id))}
        />
        <div className="beleb-chips" role="list" aria-label="Bands">
          {state.bands.map((b, i) => {
            const d = m?.dyn[b.id] ?? 0;
            return (
              <button key={b.id} role="listitem" className="beleb-chip" data-on={b.on} data-sel={b.id === sel} style={{ ['--chip' as string]: colour(b.id) }} onClick={() => setSel(b.id)}
                aria-label={`Band ${i + 1}, ${BAND_LABELS[b.type]}, ${formatHz(b.freq)}${hasGain(b.type) ? `, ${formatDb(b.gain)}` : ''}${b.dyn.on ? `, dynamic ${formatDb(d)}` : ''}${b.on ? '' : ', off'}`}>
                <span className="beleb-chip-n">{i + 1}</span>
                <span className="beleb-chip-t">{BAND_LABELS[b.type]}</span>
                <span className="beleb-chip-v">{formatHz(b.freq)}</span>
                {b.dyn.on && hasGain(b.type) ? <span className="beleb-chip-gr">{perf ? formatDb(d) : <Meter value={Math.abs(d) / Math.max(1, Math.abs(b.dyn.range))} label={`Band ${i + 1} dynamic gain`} length={36} />}</span> : null}
              </button>
            );
          })}
          {state.bands.length < MAX_BANDS ? <PillButton onClick={() => addBand(1000, 0)}>Add band</PillButton> : null}
        </div>
      </GlassCard>

      <div className="beleb-lower">
        {selected ? <BandPanel band={selected} index={state.bands.indexOf(selected)} meter={m} perf={perf} onChange={(f) => updateBand(selected.id, f)} onRemove={() => removeBand(selected.id)} /> : (
          <GlassCard variant="panel"><p className="beleb-hint">Double-click the graph to add a band, or pick one below it.</p></GlassCard>
        )}
        <GlassCard variant="panel" className="beleb-out">
          <SectionHeading title="Output" />
          <Toggle label="Auto gain" description={`Keeps pink noise at the same loudness through the curve${state.autoGain && m ? ` (${formatDb(m.auto)} now)` : ''}.`} checked={state.autoGain} onChange={setAuto} />
          <Param label="Output" min={LIMITS.outDb[0]} max={LIMITS.outDb[1]} step={0.1} value={state.outDb} defaultValue={0} format={formatDb} onChange={setOut} />
          <PillButton onClick={() => step(undo, redo)} disabled={!undo.current.length}>Undo</PillButton>{' '}
          <PillButton onClick={() => step(redo, undo)} disabled={!redo.current.length}>Redo</PillButton>
          {remote ? null : <Shortcuts />}
        </GlassCard>
      </div>
    </div>
  );
}

function BandPanel({ band: b, index, meter, perf, onChange, onRemove }: { band: Band; index: number; meter: BelebMeterReply | null; perf: boolean; onChange: (f: (b: Band) => Band) => void; onRemove: () => void }) {
  const d = meter?.dyn[b.id] ?? 0, lvl = meter?.level[b.id] ?? -120;
  const set = (p: Partial<Band>) => onChange((x) => ({ ...x, ...p }));
  const setDyn = (p: Partial<Band['dyn']>) => onChange((x) => ({ ...x, dyn: { ...x.dyn, ...p } }));
  const logParam = (label: string, v: number, lo: number, hi: number, def: number, fmt: (x: number) => string, f: (x: number) => void) => (
    <Param label={label} min={0} max={1} step={0.001} value={Math.log(v / lo) / Math.log(hi / lo)} defaultValue={Math.log(def / lo) / Math.log(hi / lo)}
      format={(u) => fmt(lo * (hi / lo) ** u)} onChange={(u) => f(lo * (hi / lo) ** u)} />
  );
  const dynOk = hasGain(b.type);
  return (
    <GlassCard variant="panel" className="beleb-band" >
      <div className="beleb-band-head" style={{ ['--chip' as string]: colour(b.id) }}>
        <SectionHeading title={`Band ${index + 1}`} meta={BAND_LABELS[b.type]} />
        <Toggle label="On" checked={b.on} onChange={(on) => set({ on })} />
        <PillButton danger onClick={onRemove}>Remove</PillButton>
      </div>
      <div className="beleb-band-grid">
        <Select label="Type" layout="stack" value={b.type} options={BAND_TYPES.map((t) => ({ value: t, label: BAND_LABELS[t] }))}
          onChange={(t) => set({ type: t, q: defaultQ(t), gain: hasGain(t) ? b.gain : 0 })} />
        <Select label="Placement" layout="stack" value={b.place} options={PLACEMENTS.map((p) => ({ value: p, label: PLACEMENT_LABELS[p] }))} onChange={(place) => set({ place })} />
        {hasSlope(b.type) ? <Segmented label="Slope" value={String(b.slope)} options={SLOPES.map((s) => ({ value: String(s), label: `${s} dB/oct` }))} onChange={(s) => set({ slope: Number(s) as Slope })} /> : null}
        {logParam('Frequency', b.freq, 10, 30000, 1000, formatHz, (freq) => set({ freq: Math.round(freq * 10) / 10 }))}
        {hasGain(b.type) ? <Param label={b.type === 'tilt' ? 'Tilt' : 'Gain'} min={-RANGE - 12} max={RANGE + 12} step={0.1} value={b.gain} defaultValue={0} format={formatDb} onChange={(gain) => set({ gain })} /> : null}
        {hasQ(b.type) ? logParam('Q', b.q, LIMITS.q[0], LIMITS.q[1], defaultQ(b.type), (q) => q.toFixed(2), (q) => set({ q })) : null}
      </div>
      {dynOk ? (
        <div className="beleb-dyn">
          <div className="beleb-dyn-head">
            <Toggle label="Dynamic" description="The band moves with its own level (or the key's): set a range, then a threshold." checked={b.dyn.on} onChange={(on) => setDyn({ on })} />
            {b.dyn.on ? (
              <div className="beleb-gr" aria-live="off">
                {perf ? null : <Meter value={Math.abs(d) / Math.max(1, Math.abs(b.dyn.range))} label="Dynamic gain" length={140} />}
                <span className="beleb-num">{formatDb(d)}</span>
                <Badge tone={lvl > b.dyn.threshold ? 'info' : 'neutral'}>in {lvl < -99 ? '-inf' : lvl.toFixed(1)} dB</Badge>
              </div>
            ) : null}
          </div>
          {b.dyn.on ? (
            <div className="beleb-band-grid">
              <Param label="Range" min={LIMITS.range[0]} max={LIMITS.range[1]} step={0.1} value={b.dyn.range} defaultValue={-6} format={formatDb} onChange={(range) => setDyn({ range })} />
              <Param label="Threshold" min={LIMITS.threshold[0]} max={0} step={0.1} value={b.dyn.threshold} defaultValue={-30} unit="dB" onChange={(threshold) => setDyn({ threshold })} />
              {logParam('Ratio', b.dyn.ratio, 1, 100, 4, (r) => (r >= 99 ? 'inf:1' : `${r.toFixed(1)}:1`), (ratio) => setDyn({ ratio }))}
              {logParam('Attack', b.dyn.attack, LIMITS.attack[0], LIMITS.attack[1], 10, (v) => `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`, (attack) => setDyn({ attack }))}
              {logParam('Release', b.dyn.release, LIMITS.release[0], LIMITS.release[1], 120, (v) => `${Math.round(v)} ms`, (release) => setDyn({ release }))}
              <Segmented label="Listens to" value={b.dyn.source} options={[{ value: 'self', label: 'Own band' }, { value: 'external', label: 'Key input' }]} onChange={(source) => setDyn({ source })} />
            </div>
          ) : null}
        </div>
      ) : <p className="beleb-hint">{BAND_LABELS[b.type]} bands have no gain, so they can't be dynamic.</p>}
    </GlassCard>
  );
}

const KEYS: [string, string][] = [
  ['Double-click', 'add a band'], ['Drag', 'move (Shift: fine)'], ['Scroll', 'width (Q)'], ['Alt-click', 'band on or off'],
  ['1-9', 'pick a band'], ['Tab', 'next band (graph focused)'], ['Arrows', 'move it'], ['[ ]', 'width'], ['Delete', 'remove'],
  ['E', 'band on or off'], ['D', 'dynamic on or off'], ['B', 'bypass'], ['A', 'analyser'], ['M', 'phase mode'],
  ['Mod+Z', 'undo (Shift: redo)'], ['Mod+Alt+P', 'Performance mode'],
];
function Shortcuts() {
  return (
    <details className="beleb-keys">
      <summary>Keyboard</summary>
      <dl>{KEYS.map(([k, v]) => <div key={k}><dt><Keycap>{k}</Keycap></dt><dd>{v}</dd></div>)}</dl>
    </details>
  );
}

// ---------------------------------------------------------------- the standalone page


type Source = 'loop' | 'pink' | 'file';
const SOURCE_OPTIONS: { value: Source; label: string }[] = [{ value: 'loop', label: 'Drum and bass loop' }, { value: 'pink', label: 'Pink noise' }, { value: 'file', label: 'Your file' }];

interface Rig { ctx: AudioContext; eq: BelebNode; src: AudioBufferSourceNode | null; key: AudioBufferSourceNode | null; keyAn: AnalyserNode; level: GainNode }

/** The standalone page: beleb on the shared bus context with demo sources. Audio starts on Play. */
export default function BelebPage() {
  const rig = useRef<Rig | null>(null);
  const [ready, setReady] = useState<Rig | null>(null);
  const [playing, setPlaying] = useState(false);
  const [source, setSource] = useState<Source>('loop');
  const [file, setFile] = useState<AudioBuffer | null>(null);
  const [fileName, setFileName] = useState('');
  const [compareId, setCompareId] = useState('kick');
  const [taps, setTaps] = useState<{ id: string; label: string }[]>([]);
  const [compare, setCompare] = useState<{ label: string; analyser: AnalyserNode } | null>(null);
  const loop = useRef<{ mix: AudioBuffer; kick: AudioBuffer; pink: AudioBuffer } | null>(null);

  const ensure = useCallback(async (): Promise<Rig> => {
    if (rig.current) return rig.current;
    const r = routing();
    const ctx = r.ctx as AudioContext;
    await r.resume();
    const eq = createBelebNode(ctx, { state: structuredClone(PRESETS.find((p) => p.id === 'carve')!.state) });
    const level = ctx.createGain(); level.gain.value = 0.8;
    const ch = r.channel('eq:beleb', { name: 'beleb (EQ page)', source: 'playground' });
    eq.output.connect(level).connect(ch.input);
    const keyAn = ctx.createAnalyser(); keyAn.fftSize = 4096; keyAn.smoothingTimeConstant = 0.8;
    const sr = ctx.sampleRate;
    const mk = (chs: Float32Array[]) => { const b = ctx.createBuffer(2, chs[0]!.length, sr); b.copyToChannel(chs[0]! as Float32Array<ArrayBuffer>, 0); b.copyToChannel(chs[1]! as Float32Array<ArrayBuffer>, 1); return b; };
    const l = dnbLoop(sr);
    loop.current = { mix: mk(l.mix), kick: mk(l.kick), pink: mk(pinkNoise(sr, 4)) };
    const out: Rig = { ctx, eq, src: null, key: null, keyAn, level };
    rig.current = out; setReady(out);
    return out;
  }, []);

  const stop = useCallback(() => {
    const r = rig.current;
    if (!r) return;
    for (const s of [r.src, r.key]) { try { s?.stop(); s?.disconnect(); } catch { /* gone */ } }
    r.src = null; r.key = null; r.eq.setKey(null);
    setPlaying(false);
  }, []);

  const play = useCallback(async (which: Source = source) => {
    const r = await ensure();
    stop();
    const bufs = loop.current!;
    const buf = which === 'loop' ? bufs.mix : which === 'pink' ? bufs.pink : file;
    if (!buf) return;
    const at = r.ctx.currentTime + 0.05;
    const s = r.ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.connect(r.eq.input); s.start(at);
    r.src = s;
    if (which === 'loop') {
      // The kick alone, in time, keys the EQ's sidechain (bands set to "Key input" listen to it).
      const k = r.ctx.createBufferSource(); k.buffer = bufs.kick; k.loop = true; k.connect(r.keyAn); r.eq.setKey(k); k.start(at);
      r.key = k;
    }
    setPlaying(true);
  }, [ensure, stop, source, file]);

  useEffect(() => () => { stop(); rig.current?.eq.dispose(); rig.current?.level.disconnect(); try { routing().remove('eq:beleb'); } catch { /* gone */ } }, [stop]);

  // Collision source: the demo kick, or any other channel on the bus.
  useEffect(() => {
    if (!ready) return;
    const list = routing().listTaps().filter((t) => t.id !== 'eq:beleb' && t.kind === 'channel').map((t) => ({ id: t.id, label: t.label }));
    setTaps(list);
  }, [ready, playing]);
  useEffect(() => {
    if (!ready) { setCompare(null); return; }
    if (compareId === 'none') { setCompare(null); return; }
    if (compareId === 'kick') { setCompare({ label: 'Kick', analyser: ready.keyAn }); return; }
    const t = routing().tap(compareId, 'post');
    if (!t) { setCompare(null); return; }
    const an = ready.ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0.8;
    t.node.connect(an);
    setCompare({ label: taps.find((x) => x.id === compareId)?.label ?? compareId, analyser: an });
    return () => { try { t.node.disconnect(an); } catch { /* gone */ } t.release(); };
  }, [ready, compareId, taps]);

  const onFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const r = await ensure();
    try {
      const buf = await r.ctx.decodeAudioData(await f.arrayBuffer());
      setFile(buf); setFileName(f.name); setSource('file'); void play('file');
    } catch { setFileName(`${f.name}: couldn't read that file`); }
  };

  return (
    <main className="beleb-page">
      <header className="beleb-head">
        <div>
          <h1>beleb <span className="beleb-sub">dynamic EQ</span></h1>
          <p className="beleb-line">Up to 16 bands. Each one can move with its own level, or with another track's (the key input).</p>
        </div>
        <div className="beleb-transport">
          <Select label="Source" value={source} options={SOURCE_OPTIONS} onChange={(s) => { setSource(s); if (playing) void play(s); }} />
          {playing ? <PillButton onClick={stop}>Stop</PillButton> : <PrimaryButton onClick={() => void play()} disabled={source === 'file' && !file}>Play</PrimaryButton>}
          <Select label="Collision hint" value={compareId} options={[{ value: 'none', label: 'Off' }, { value: 'kick', label: 'Demo kick' }, ...taps.map((t) => ({ value: t.id, label: t.label }))]} onChange={setCompareId} />
        </div>
      </header>
      <CaptureMount tool="eq" name="beleb EQ" nodes={() => rig.current?.level} />
      {source === 'file' ? <Dropzone label="Drop an audio file to play through the EQ" accept="audio/*" onFiles={(f) => void onFiles(f)} hint={fileName || 'It stays in this tab; nothing is uploaded.'} /> : null}
      {ready ? <BelebEditor node={ready.eq} sampleRate={ready.ctx.sampleRate} compare={compare} /> : (
        <GlassCard variant="panel"><p className="beleb-hint">Press Play to start the audio. The demo loop's kick keys the "Bass under the kick" preset.</p></GlassCard>
      )}
      {/* Links only where the flavour has the internet; offline builds keep the names (the bundler drops the addresses). */}
      <p className="beleb-credits">
        Filter maths from published work, written for ozo (no code copied): Robert Bristow-Johnson's {__OZO_NET__ ? <a href="https://www.w3.org/TR/audio-eq-cookbook/" target="_blank" rel="noreferrer">Audio EQ Cookbook</a> : 'Audio EQ Cookbook'} (Zero latency),
        Martin Vicanek's {__OZO_NET__ ? <a href="https://vicanek.de/articles/BiquadFits.pdf" target="_blank" rel="noreferrer">Matched Second Order Digital Filters</a> : 'Matched Second Order Digital Filters'} (Analog match), and
        Paul Kellet's {__OZO_NET__ ? <a href="https://www.firstpr.com.au/dsp/pink-noise/" target="_blank" rel="noreferrer">pink-noise filter</a> : 'pink-noise filter'} (the demo noise).
      </p>
    </main>
  );
}
