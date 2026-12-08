// folof's page in ozo (#/folof): the presets playing against the demo loop (or whatever ozo plays), the noise gallery
// and the graph editor, with every control in dockable panels (maia-ui DockDeck/DockWindow: drag, dock, fold to a
// strip, idle fade, H shows or hides them, Shift+H is the clean view). Behind the Experimental switch. maia-ui controls
// only; dark only.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Badge, CommandLine, comfortState, CopyButton, DOCK_ACCENTS, DockDeck, DockWindow, Dropzone, Experimental, ExperimentalBadge, ExperimentalToggle, GlassCard, Meter, Note,
  PillButton, PrimaryButton, SectionHeading, Segmented, Select, Slider, StatusPill, Tabs, TextArea, TextField, Toggle, XYPad, useComfort, useDockDeck,
} from 'maia-ui';
import { addNode, connect, disconnect, inputsOf, removeNode, renderOrder, type Graph, type GraphNode } from './graph';
import { NOISE } from './glsl/noise';
import { NODES, nodeDef, type ParamDef } from './nodes';
import { DEFAULT_PRESET, PRESETS, directorFor, presetById, presetGraph } from './presets';
import { FolofPlayer, loadSharp, saveSharp } from './player';
import { busSource } from './feed';
import { playDemo } from './demo';
import { followMotionBus } from './events';
import { imageFromFile, pageCanvases, startCamera, startScreen, videoFromFile, type MediaHandle } from './media';
import { captionLines } from './caption';
import { MELD_SECONDS, followControl, runLine, sendControl } from './remote';
import { DEFAULT_DRIFT, Drift, applyDrift, driftNeedsLovedPeers, runDrift, type DriftPatch, type DriftSettings } from './drift';
import { onFolofEvent } from './events';
import type { HostAsk } from './director';
import { SIGNALS, type Curve, type SignalFrame, type SignalId, type SignalMap } from './signals';
import { mutateParams, randomParams, loadSnaps, saveSnaps, type Snapshot } from './snapshots';
import './folof.css';

const DECK = 'ozo.dock.v1';
type Tab = 'presets' | 'noise' | 'graph';
const CURVES: { value: Curve; label: string }[] = [{ value: 'linear', label: 'Linear' }, { value: 'ease', label: 'Ease' }, { value: 'exp', label: 'Exp' }, { value: 'log', label: 'Log' }, { value: 'step', label: 'Step' }];
const SIGNAL_OPTS = SIGNALS.map((s) => ({ value: s.id, label: s.name }));
const fmt = (p: ParamDef, v: number) => (p.options ? p.options[Math.round(v)] ?? String(v) : p.int ? String(Math.round(v)) : Math.abs(p.max - p.min) < 0.2 ? v.toFixed(4) : v.toFixed(2));

/** Use the shell's DockDeck when it has one; otherwise this page brings its own (standalone). */
function Deck({ children }: { children: ReactNode }) {
  const deck = useDockDeck();
  return deck ? <>{children}</> : <DockDeck page="/folof" storageKey={DECK}>{children}</DockDeck>;
}

export default function FolofPage() {
  return (
    <div className="folof-page">
      <header className="folof-head">
        <div className="folof-row"><SectionHeading title="folof: shaders that flow" /><ExperimentalBadge id="folof" /></div>
        <p className="folof-line">Noise, feeds and audio-reactive looks you can patch together: any picture can feed any shader. Learned from Holo, iris, Shader Lab, the fm stage, the stream view and the vapor heading.</p>
      </header>
      <Experimental id="folof" fallback={<Off />}>
        <Deck><Folof /></Deck>
      </Experimental>
    </div>
  );
}

function Off() {
  return (
    <GlassCard variant="panel">
      <p>folof is experimental. Turn Experimental on to open the shader graph, the live feeds and the audio-reactive presets. Off keeps every page as it is.</p>
      <ExperimentalToggle />
    </GlassCard>
  );
}

function Folof() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<FolofPlayer | null>(null);
  const [presetId, setPresetId] = useState(() => {
    const saved = localStorage.getItem('ozo.folof.preset');
    if (!saved || saved === 'voxel-chrome') {
      if (saved === 'voxel-chrome') localStorage.setItem('ozo.folof.preset', DEFAULT_PRESET);
      return DEFAULT_PRESET;
    }
    return presetById(saved) ? saved : DEFAULT_PRESET;
  });
  const graph = useRef<Graph>(presetGraph(presetId) ?? presetGraph(DEFAULT_PRESET)!);
  const [rev, setRev] = useState(0);
  const bump = useCallback(() => setRev((r) => r + 1), []);
  const [tab, setTab] = useState<Tab>('presets');
  const [selected, setSelected] = useState<string>(() => graph.current.nodes[0]?.id ?? 'out');
  const [strength, setStrength] = useState(() => presetById(presetId)?.strength ?? 0.7);
  const [sharp, setSharp] = useState(loadSharp);
  useEffect(() => { saveSharp(sharp); if (player.current) player.current.sharp = sharp; }, [sharp]);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sound, setSound] = useState<'off' | 'demo' | 'bus'>('off');
  const demo = useRef<{ stop(): void; clock(): number } | null>(null);
  const sig = useRef<SignalFrame | null>(null);
  const [, setTick] = useState(0);
  const { state: comfort } = useComfort();
  const deck = useDockDeck();
  // first visit: open the Controls panel once (after that the deck remembers what he left open)
  useEffect(() => { if (deck && !localStorage.getItem('ozo.folof.panels')) { localStorage.setItem('ozo.folof.panels', '1'); deck.open('shaders-controls'); deck.open('shaders-signals'); } }, [deck]);

  useEffect(() => {
    if (!canvas.current) return;
    try {
      const p = new FolofPlayer(canvas.current, { graph: graph.current, strength, onError: (id, m) => setErrors((e) => ({ ...e, [id]: m })), onFrame: (s) => { sig.current = s; }, director: directorFor(presetId) });
      p.sharp = loadSharp();
      player.current = p; p.start();
    } catch (e) { setError((e as Error).message); }
    // the control channel: lines sent from a chat session or the starfield dashboard run here too
    const offControl = followControl((line) => { if (player.current) runLine(player.current, line, (a) => askRef.current(a)); });
    // the drift: the looks evolve on their own (off until switched on; settings kept on this Mac)
    const offDrift = runDrift({
      drift: drift.current,
      current: () => presetRef.current,
      go: (id, meld) => goRef.current(id, meld),
      field: () => {
        const f = graph.current.nodes.find((n) => n.kind === 'voxel');
        const base = presetGraph(presetRef.current)?.nodes.find((n) => n.kind === 'voxel')?.params;
        return f && base ? { id: f.id, base } : null;
      },
      morph: (snap, sec) => { const p = player.current; if (p) p.runner.morphTo(snap, sec, p.time); },
      reduce: () => comfortState().reduceMotion,
      now: () => performance.now() / 1000,
    }, (onSection) => onFolofEvent((e) => { if (e.type === 'section') onSection(); }));
    const meters = setInterval(() => setTick((t) => t + 1), 1000 / 12);
    let offMotion: (() => void) | null = null, gone = false;
    void followMotionBus().then((off) => { if (gone) off(); else offMotion = off; });
    return () => { gone = true; offControl(); offDrift(); offMotion?.(); clearInterval(meters); player.current?.dispose(); player.current = null; demo.current?.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (player.current) player.current.strength = strength; }, [strength]);

  const setGraph = useCallback((g: Graph, meld = 0) => { graph.current = g; player.current?.setGraph(g, meld); bump(); }, [bump]);
  const pickPreset = (id: string, meld = 0) => {
    const g = presetGraph(id); if (!g) return;
    localStorage.setItem('ozo.folof.preset', id);
    setPresetId(id); setStrength(presetById(id)?.strength ?? 0.7); setErrors({});
    setGraph(g, meld); setSelected(g.nodes[0]?.id ?? g.out);
    // a shell preset keeps the running shell (its history and log) when there is one
    const p = player.current; if (!p) return;
    const next = directorFor(id);
    p.setDirector(next && p.director ? p.director : next);
    if (p.director) p.director.onAsk = (a) => askRef.current(a);
  };
  // what a shell command asks of the page: switch preset (a meld, never a cut), set strength, change the drift
  const askRef = useRef<(a: HostAsk) => void>(() => {});
  askRef.current = (a) => {
    if (a.strength !== undefined) setStrength(a.strength);
    if (a.preset && presetById(a.preset)) pickPreset(a.preset, MELD_SECONDS);
    if (a.drift) patchDrift(a.drift);
  };
  const presetRef = useRef(presetId); presetRef.current = presetId;
  const goRef = useRef<(id: string, meld: number) => void>(() => {});
  goRef.current = (id, meld) => { if (presetById(id)) pickPreset(id, meld); };
  const drift = useRef(new Drift(loadDrift()));
  const patchDrift = (p: DriftPatch) => { drift.current.update(p); saveDrift(drift.current.settings); bump(); };
  useEffect(() => { const d = player.current?.director; if (d) d.onAsk = (a) => askRef.current(a); }, []);

  const startSound = async (kind: 'demo' | 'bus' | 'off') => {
    demo.current?.stop(); demo.current = null;
    const p = player.current; if (!p) return;
    if (kind === 'off') { p.setSource(null); p.setClock(undefined); setSound('off'); return; }
    const src = await busSource();
    p.setSource(src);
    if (kind === 'demo') { demo.current = await playDemo(); p.setClock(demo.current.clock); }
    else { const { routing } = await import('../bus'); const ctx = routing().ctx; await ctx.resume(); p.setClock(() => ctx.currentTime); }
    setSound(kind);
  };

  const node = graph.current.nodes.find((n) => n.id === selected) ?? graph.current.nodes[0]!;
  const preset = presetById(presetId);
  const s = sig.current;

  return (
    <div className="folof-main">
      <div className="folof-stage">
        <canvas ref={canvas} className="folof-canvas" aria-label="folof output" data-feed="folof" />
        {error ? <div className="folof-error">{error}</div> : null}
        <MediaMarks player={player} graph={graph.current} rev={rev} />
      </div>
      <div className="folof-bar">
        <Segmented label="Sound" value={sound} onChange={(v) => void startSound(v)} options={[{ value: 'off', label: 'Silent' }, { value: 'demo', label: 'Demo loop' }, { value: 'bus', label: 'What ozo plays' }]} />
        <div className="folof-strength"><Slider label="Strength" value={strength} min={0} max={1} step={0.01} display={`${Math.round(strength * 100)}%`} onChange={setStrength} defaultValue={preset?.strength ?? 0.7} /></div>
        {comfort.reduceMotion || comfort.performance || comfort.calm ? <Badge tone="info">{comfort.calm ? 'Calm: one frame held' : comfort.performance ? 'Performance: 8 fps, half size' : 'Reduce motion: slowed'}</Badge> : null}
        {player.current ? <Resolution player={player.current} /> : null}
        <PillButton size="sm" pressed={sharp} title="Sharp: render at full size always, with no automatic step-down (costs more on a busy machine)" onClick={() => setSharp(!sharp)}>Sharp</PillButton>
        <PillButton size="sm" onClick={() => DOCK_IDS.forEach((id) => deck?.open(id))}>Show panels</PillButton>
      </div>
      <Tabs label="folof" value={tab} onChange={setTab} tabs={[{ value: 'presets', label: 'Presets', meta: PRESETS.length }, { value: 'noise', label: 'Noise gallery', meta: NOISE.length - 1 }, { value: 'graph', label: 'Graph', meta: graph.current.nodes.length }]} />
      {tab === 'presets' ? (
        <div className="folof-presets">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className="folof-preset" aria-pressed={p.id === presetId} onClick={() => pickPreset(p.id)}>
              <span className="folof-preset-name">{p.name}{p.loved ? <span className="folof-love" title="Learns from a look he loves"> ★</span> : null}{p.experimental ? <> <Badge tone="warn" variant="outline">camera</Badge></> : null}</span>
              <span className="folof-preset-line">{p.line}</span>
              <span className="folof-preset-from">From: {p.from}</span>
            </button>
          ))}
        </div>
      ) : tab === 'noise' ? <NoiseGallery graph={graph} setGraph={setGraph} setSelected={setSelected} /> : (
        <GraphEditor graph={graph.current} setGraph={setGraph} selected={node.id} setSelected={setSelected} errors={errors} />
      )}
      <Deck>
        <DockWindow id="shaders-controls" title={`Controls: ${nodeDef(node.kind)?.name ?? node.kind}`} tabTitle="Controls" defaultSide="right" accents={DOCK_ACCENTS}
          strip={<span className="folof-strip">{nodeDef(node.kind)?.name} · {Object.keys(node.params).length} controls</span>}>
          <Controls node={node} graph={graph.current} setSelected={setSelected} bump={bump} player={player} presetId={presetId} />
        </DockWindow>
        <DockWindow id="shaders-signals" title="Signals" defaultSide="bottom-left" accents={DOCK_ACCENTS}
          strip={<span className="folof-strip">{s ? `level ${Math.round(s.rms * 100)} · ${s.bpm ? `${s.bpm} BPM` : 'no tempo'}` : 'silent'}</span>}>
          <Signals s={s} />
        </DockWindow>
        <DockWindow id="shaders-drift" title="Drift" defaultSide="right" accents={DOCK_ACCENTS}
          strip={<span className="folof-strip">{drift.current.settings.on ? `Drifting · next in ${Math.round(drift.current.left(performance.now() / 1000) ?? 0)} s` : 'Drift off'}</span>}>
          <DriftPanel drift={drift.current.settings} left={drift.current.left(performance.now() / 1000)} patch={patchDrift} current={presetId} />
        </DockWindow>
        <DockWindow id="shaders-shell" title="Shell" defaultSide="bottom-right" accents={DOCK_ACCENTS}
          strip={<span className="folof-strip">{player.current?.director ? `${player.current.director.history.length} lines run` : 'Type preset voxel-shell'}</span>}>
          <Shell player={player} ask={(a) => askRef.current(a)} />
        </DockWindow>
        <DockWindow id="shaders-feeds" title="Feeds" defaultSide="bottom-right" accents={DOCK_ACCENTS}
          strip={<span className="folof-strip">Images, video, camera, screen</span>}>
          <Feeds graph={graph.current} setGraph={setGraph} player={player} rev={rev} />
        </DockWindow>
      </Deck>
    </div>
  );
}

const DOCK_IDS = ['shaders-controls', 'shaders-signals', 'shaders-drift', 'shaders-shell', 'shaders-feeds'];

// ---- drift panel ---------------------------------------------------------------------------------------------------

const DRIFT_KEY = 'ozo.folof.drift';
function loadDrift(): DriftSettings {
  try {
    const s = JSON.parse(localStorage.getItem(DRIFT_KEY) ?? 'null') as Partial<DriftSettings> | null;
    if (!s) return DEFAULT_DRIFT;
    const looks = s.looks ?? DEFAULT_DRIFT.looks;
    const loved = PRESETS.filter((p) => p.loved && !p.experimental).map((p) => p.id);
    // Old DEFAULT_DRIFT (voxel trio) and leftover chrome-in-peers pools stay sticky on disk — clear them.
    if (driftNeedsLovedPeers(looks, loved)) {
      localStorage.removeItem(DRIFT_KEY);
      return DEFAULT_DRIFT;
    }
    return applyDrift(DEFAULT_DRIFT, { ...s, weights: Object.fromEntries(looks.map((l) => [l.id, l.weight])), replace: true });
  } catch { return DEFAULT_DRIFT; }
}
function saveDrift(s: DriftSettings) { localStorage.setItem(DRIFT_KEY, JSON.stringify(s)); }
const secs = (v: number) => (v >= 120 ? `${Math.round(v / 60)} min` : `${Math.round(v)} s`);

/** The looks evolving on their own: which presets, how much of each, how long each holds, how far the params wander. */
function DriftPanel({ drift, left, patch, current }: { drift: DriftSettings; left: number | null; patch: (p: DriftPatch) => void; current: string }) {
  const [add, setAdd] = useState('');
  const options = PRESETS.filter((p) => !drift.looks.some((l) => l.id === p.id)).map((p) => ({ value: p.id, label: p.name }));
  const total = drift.looks.reduce((a, l) => a + l.weight, 0) || 1;
  return (
    <div className="folof-drift">
      <Toggle label="Drift" description={drift.on ? (left === null ? 'Starting' : `On: ${presetById(current)?.name ?? current} now, the next look in ${secs(left)}`) : 'Off: the look stays until you change it'} checked={drift.on} onChange={(on) => patch({ on })} />
      <SectionHeading title="Looks and how much of each" />
      {drift.looks.map((l) => (
        <div key={l.id} className="folof-drift-look">
          <Slider label={presetById(l.id)?.name ?? l.id} value={l.weight} min={0.5} max={10} step={0.5} display={`${Math.round((l.weight / total) * 100)}%`} onChange={(w) => patch({ weights: { [l.id]: w } })} defaultValue={1} />
          <PillButton size="sm" onClick={() => patch({ weights: { [l.id]: 0 } })}>Take out</PillButton>
        </div>
      ))}
      {options.length ? (
        <div className="folof-row">
          <Select label="Add a look" value={add} options={[{ value: '', label: 'Choose a preset' }, ...options]} onChange={setAdd} />
          <PillButton size="sm" disabled={!add} onClick={() => { patch({ weights: { [add]: 1 } }); setAdd(''); }}>Add</PillButton>
        </div>
      ) : null}
      <SectionHeading title="Timing" />
      <Slider label="Hold" value={drift.hold} min={10} max={600} step={5} display={secs(drift.hold)} onChange={(hold) => patch({ hold })} defaultValue={DEFAULT_DRIFT.hold} />
      <Slider label="Vary the hold" value={drift.vary} min={0} max={1} step={0.05} display={`±${Math.round(drift.vary * 100)}%`} onChange={(vary) => patch({ vary })} defaultValue={DEFAULT_DRIFT.vary} />
      <Slider label="Meld" value={drift.meld} min={0} max={15} step={0.5} display={drift.meld ? `${drift.meld} s` : 'Cut'} onChange={(meld) => patch({ meld })} defaultValue={DEFAULT_DRIFT.meld} />
      <Slider label="Wander inside a look" value={drift.wander} min={0} max={1} step={0.05} display={`${Math.round(drift.wander * 100)}%`} onChange={(wander) => patch({ wander })} defaultValue={DEFAULT_DRIFT.wander} />
      <Toggle label="Move with the music" description={`A new section or genre moves to the next look (after ${secs(drift.min)})`} checked={drift.follow} onChange={(follow) => patch({ follow })} />
      <Slider label="Shortest hold" value={drift.min} min={0} max={300} step={5} display={secs(drift.min)} onChange={(min) => patch({ min })} defaultValue={DEFAULT_DRIFT.min} />
    </div>
  );
}

// ---- shell panel ---------------------------------------------------------------------------------------------------

/** The folof shell by hand: type a line (it runs here, or on every following player: the stream overlay, other tabs),
 *  fold the terminal window on the picture, and turn the self-typing script on or off. */
function Shell({ player, ask }: { player: React.RefObject<FolofPlayer | null>; ask: (a: HostAsk) => void }) {
  const [everywhere, setEverywhere] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => { const i = setInterval(() => setTick((t) => t + 1), 500); return () => clearInterval(i); }, []);
  const d = player.current?.director ?? null;
  const run = async (line: string) => {
    if (everywhere) {
      const r = await sendControl(line, 'folof page');
      setNote(r.ok ? `Sent to ${r.listening ?? 0} following player${r.listening === 1 ? '' : 's'}` : `Not sent: ${r.error ?? 'no server'}`);
    } else if (player.current) { runLine(player.current, line, ask, 'you'); setNote(null); }
  };
  return (
    <div className="folof-shell">
      <pre className="folof-shell-log" aria-live="polite">{d ? d.lines.slice(-10).join('\n') || 'type help' : 'This preset has no shell. Type preset voxel-shell.'}</pre>
      <CommandLine label="folof shell" prompt="ozo@folof:~$" placeholder="help · palette rose · morph --shape hex · sudo rave" history={d?.history ?? []} onRun={(l) => void run(l)} />
      <div className="folof-row">
        <PillButton size="sm" disabled={!d} aria-pressed={d?.shellOpen ?? false} onClick={() => d?.run(d.shellOpen ? 'shell close' : 'shell open')}>{d?.shellOpen === false ? 'Open terminal' : 'Fold terminal'}</PillButton>
        <PillButton size="sm" disabled={!d} aria-pressed={d?.auto ?? false} onClick={() => d?.run(d.auto ? 'auto off' : 'auto on')}>{d?.auto === false ? 'Script: off' : 'Script: on'}</PillButton>
        <PillButton size="sm" aria-pressed={everywhere} onClick={() => setEverywhere((v) => !v)}>{everywhere ? 'Sends to every player' : 'Runs here only'}</PillButton>
      </div>
      {note ? <Note>{note}</Note> : null}
    </div>
  );
}

// ---- controls panel ------------------------------------------------------------------------------------------------

function Controls({ node, graph, setSelected, bump, player, presetId }: { node: GraphNode; graph: Graph; setSelected: (id: string) => void; bump: () => void; player: React.RefObject<FolofPlayer | null>; presetId: string }) {
  const def = nodeDef(node.kind);
  const [snaps, setSnaps] = useState<Snapshot[]>(() => loadSnaps(presetId));
  const [morphS, setMorphS] = useState(2);
  useEffect(() => setSnaps(loadSnaps(presetId)), [presetId]);
  if (!def) return null;
  const set = (id: string, v: number) => { node.params[id] = v; bump(); };
  const maps = node.maps ?? [];
  const setMaps = (m: SignalMap[]) => { node.maps = m; bump(); };
  const pct = (p: ParamDef) => (node.params[p.id]! - p.min) / (p.max - p.min);
  return (
    <div className="folof-controls">
      <Select label="Node" value={node.id} onChange={setSelected} options={renderOrder(graph).map((n) => ({ value: n.id, label: `${nodeDef(n.kind)?.name ?? n.kind} (${n.id})` }))} />
      <div className="folof-row">
        <PillButton size="sm" onClick={() => { randomParams(node, def); bump(); }}>Randomise</PillButton>
        <PillButton size="sm" onClick={() => { mutateParams(node, def, 0.12); bump(); }}>Mutate</PillButton>
      </div>
      {(def.xy ?? []).slice(0, 2).map(([a, b], i) => {
        const pa = def.params.find((p) => p.id === a)!, pb = def.params.find((p) => p.id === b)!;
        return (
          <div key={i} data-accent={String(i + 1)}>
            <XYPad label={`${pa.label} and ${pb.label}`} x={pct(pa)} y={pct(pb)} display={`${pa.label} ${fmt(pa, node.params[a]!)} · ${pb.label} ${fmt(pb, node.params[b]!)}`}
              xAxis={[pa.label, '']} yAxis={[pb.label, '']}
              onChange={(x, y) => { node.params[a] = pa.min + x * (pa.max - pa.min); node.params[b] = pb.min + y * (pb.max - pb.min); bump(); }} />
          </div>
        );
      })}
      {def.params.map((p) => (
        <div key={p.id} className="folof-param">
          {p.options && p.options.length <= 6
            ? <Segmented label={p.label} showLabel value={String(Math.round(node.params[p.id]!))} onChange={(v) => set(p.id, Number(v))} options={p.options.map((o, i) => ({ value: String(i), label: o }))} />
            : p.options
              ? <Select label={p.label} value={String(Math.round(node.params[p.id]!))} onChange={(v) => set(p.id, Number(v))} options={p.options.map((o, i) => ({ value: String(i), label: o }))} />
              : <Slider label={p.label} value={node.params[p.id]!} min={p.min} max={p.max} step={p.int ? 1 : (p.max - p.min) / 400} display={fmt(p, node.params[p.id]!)} defaultValue={p.value} onChange={(v) => set(p.id, v)} />}
        </div>
      ))}
      <SectionHeading title="Reacts to" meta={`${maps.length}`} />
      {maps.map((m, i) => (
        <div key={i} className="folof-map">
          <Select label="Control" value={m.param} onChange={(v) => setMaps(maps.map((x, j) => (j === i ? { ...x, param: v } : x)))} options={def.params.map((p) => ({ value: p.id, label: p.label }))} />
          <Select label="Signal" value={m.source} onChange={(v) => setMaps(maps.map((x, j) => (j === i ? { ...x, source: v as SignalId } : x)))} options={SIGNAL_OPTS} />
          <Slider label="Amount" value={m.amount} min={-1} max={1} step={0.01} display={`${Math.round(m.amount * 100)}%`} defaultValue={0.25} onChange={(v) => setMaps(maps.map((x, j) => (j === i ? { ...x, amount: v } : x)))} />
          <Slider label="Smoothing" value={m.smooth ?? 0} min={0} max={2} step={0.01} display={`${(m.smooth ?? 0).toFixed(2)} s`} defaultValue={0.15} onChange={(v) => setMaps(maps.map((x, j) => (j === i ? { ...x, smooth: v } : x)))} />
          <Segmented label="Curve" value={m.curve ?? 'linear'} onChange={(v) => setMaps(maps.map((x, j) => (j === i ? { ...x, curve: v } : x)))} options={CURVES} />
          <PillButton size="sm" danger onClick={() => setMaps(maps.filter((_, j) => j !== i))}>Remove</PillButton>
        </div>
      ))}
      <PillButton size="sm" onClick={() => setMaps([...maps, { param: def.params[0]!.id, source: 'low', amount: 0.25, smooth: 0.15, curve: 'ease' }])}>Add a reaction</PillButton>
      <SectionHeading title="Snapshots" meta={`${snaps.length}`} />
      <Slider label="Morph time" value={morphS} min={0} max={10} step={0.1} display={`${morphS.toFixed(1)} s`} onChange={setMorphS} defaultValue={2} />
      <div className="folof-snaps">
        {snaps.map((sn, i) => (
          <span key={i} className="folof-snap">
            <PillButton size="sm" onClick={() => { const p = player.current; if (p) p.runner.morphTo(sn.values, morphS, p.time); }}>{sn.name}</PillButton>
            <PillButton size="sm" aria-label={`Delete ${sn.name}`} onClick={() => { const n = snaps.filter((_, j) => j !== i); setSnaps(n); saveSnaps(presetId, n); }}>×</PillButton>
          </span>
        ))}
        <PillButton size="sm" onClick={() => {
          const values: Record<string, number> = {};
          for (const n of graph.nodes) for (const [k, v] of Object.entries(n.params)) values[`${n.id}.${k}`] = v;
          const n = [...snaps, { name: `Snap ${snaps.length + 1}`, values }]; setSnaps(n); saveSnaps(presetId, n);
        }}>Save snapshot</PillButton>
      </div>
    </div>
  );
}

// ---- signals panel -------------------------------------------------------------------------------------------------

function Signals({ s }: { s: SignalFrame | null }) {
  if (!s) return <Note>Silent. Pick Demo loop or What ozo plays.</Note>;
  return (
    <div className="folof-signals">
      {SIGNALS.filter((x) => x.id !== 'section').map((x, i) => (
        <div key={x.id} className="folof-signal" title={x.line} data-accent={String((i % 4) + 1)}>
          <Meter label={x.name} value={Math.min(1, s[x.id] as number)} length={120} />
          <span>{x.name}</span>
        </div>
      ))}
      <div className="folof-spectrum" aria-label="Spectrum, 32 bands">{[...s.spectrum].map((v, i) => <span key={i} style={{ height: `${Math.round(v * 100)}%` }} />)}</div>
      <p className="folof-signal-meta">{s.bpm ? `${s.bpm} BPM` : 'No tempo yet'} · section {s.section}{s.punchKind ? ` · ${s.punchKind}` : ''}{s.scene !== null ? ` · scene ${s.scene}` : ''}</p>
    </div>
  );
}

// ---- feeds panel -------------------------------------------------------------------------------------------------

function Feeds({ graph, setGraph, player, rev }: { graph: Graph; setGraph: (g: Graph) => void; player: React.RefObject<FolofPlayer | null>; rev: number }) {
  const handles = useMediaHandles();
  const mediaNodes = graph.nodes.filter((n) => nodeDef(n.kind)?.media);
  const add = (kind: string) => setGraph(addNode(graph, kind).graph);
  void rev;
  return (
    <div className="folof-feeds">
      <Note>Feeds stay on this device. Camera and screen start only when you press their button, show a mark while on, and stop with Stop.</Note>
      <div className="folof-row">
        {['image', 'video', 'camera', 'screen', 'canvas', 'text'].map((k) => <PillButton key={k} size="sm" onClick={() => add(k)}>+ {nodeDef(k)!.name}</PillButton>)}
      </div>
      {mediaNodes.length === 0 ? <Note>No feed nodes in this graph yet. Add one, then patch it in the Graph tab.</Note> : null}
      {mediaNodes.map((n) => <FeedRow key={n.id} node={n} player={player} handles={handles} setGraph={setGraph} graph={graph} />)}
    </div>
  );
}

type Handles = ReturnType<typeof useMediaHandles>;
function useMediaHandles() {
  const [map, setMap] = useState<Record<string, MediaHandle>>({});
  const ref = useRef(map); ref.current = map;
  useEffect(() => () => Object.values(ref.current).forEach((h) => h.stop()), []);
  return useMemo(() => ({
    map,
    set(id: string, h: MediaHandle | null) { setMap((m) => { m[id]?.stop(); const n = { ...m }; if (h) n[id] = h; else delete n[id]; return n; }); },
  }), [map]);
}
const handlesStore: { current: Handles | null } = { current: null };

function FeedRow({ node, player, handles, setGraph, graph }: { node: GraphNode; player: React.RefObject<FolofPlayer | null>; handles: Handles; setGraph: (g: Graph) => void; graph: Graph }) {
  handlesStore.current = handles;
  const def = nodeDef(node.kind)!;
  const h = handles.map[node.id];
  const [err, setErr] = useState<string | null>(null);
  const use = (m: MediaHandle | null) => { handles.set(node.id, m); player.current?.runner.setMedia(node.id, m?.el ?? null, m?.live ?? false); };
  const run = (f: () => Promise<MediaHandle>) => { setErr(null); f().then(use, (e: Error) => setErr(e.message || 'It did not start.')); };
  return (
    <GlassCard variant="panel">
      <div className="folof-feed-head"><strong>{def.name}</strong> <span className="folof-dim">({node.id})</span>
        {h && (node.kind === 'camera' || node.kind === 'screen') ? <StatusPill on>{node.kind === 'camera' ? 'camera on' : 'sharing screen'}</StatusPill> : null}
      </div>
      {node.kind === 'image' ? <Dropzone label="Drop or pick an image" accept="image/*" onFiles={(f) => f[0] && run(() => imageFromFile(f[0]!))} hint={h?.label} /> : null}
      {node.kind === 'video' ? <Dropzone label="Drop or pick a video" accept="video/*" onFiles={(f) => f[0] && run(() => videoFromFile(f[0]!))} hint={h?.label} /> : null}
      {node.kind === 'camera' ? (h ? <PrimaryButton danger onClick={() => use(null)}>Stop camera</PrimaryButton> : <PrimaryButton onClick={() => run(() => startCamera(() => use(null)))}>Start camera</PrimaryButton>) : null}
      {node.kind === 'screen' ? (h ? <PrimaryButton danger onClick={() => use(null)}>Stop sharing</PrimaryButton> : <PrimaryButton onClick={() => run(() => startScreen(() => use(null)))}>Share a screen or window</PrimaryButton>) : null}
      {node.kind === 'canvas' ? <CanvasPick onPick={(c, label) => use({ el: c, live: true, label, stop: () => undefined })} /> : null}
      {node.kind === 'text' && node.font !== 'caption' ? <TextField label="Words" value={node.text ?? 'ozo'} onChange={(v) => { node.text = v; setGraph({ ...graph }); }} /> : null}
      {node.kind === 'text' && node.font === 'caption' ? <CaptionFields node={node} onChange={() => setGraph({ ...graph })} /> : null}
      {err ? <Note>{err}</Note> : null}
      <PillButton size="sm" danger onClick={() => { use(null); setGraph(removeNode(graph, node.id)); }}>Remove</PillButton>
    </GlassCard>
  );
}

/** A caption feed's three lines. {date} and {time} read the clock; leave a line empty to drop it. */
function CaptionFields({ node, onChange }: { node: GraphNode; onChange: () => void }) {
  const lines = captionLines(node.text ?? '');
  const set = (i: number, v: string) => { const l = [...lines]; l[i] = v.replace(/\n/g, ' '); node.text = l.join('\n'); onChange(); };
  return (
    <div className="folof-caption-fields">
      <TextField label="Title" value={lines[0]} onChange={(v) => set(0, v)} />
      <TextField label="Big line" value={lines[1]} onChange={(v) => set(1, v)} />
      <TextField label="Sub line" value={lines[2]} onChange={(v) => set(2, v)} />
      <Note>{'{date}'} and {'{time}'} fill in from the clock. Its ink, place, glow and progress bar are on the Caption node's controls.</Note>
    </div>
  );
}

function CanvasPick({ onPick }: { onPick: (c: HTMLCanvasElement, label: string) => void }) {
  const [list, setList] = useState<{ label: string; el: HTMLCanvasElement }[]>([]);
  useEffect(() => setList(pageCanvases(document.querySelector<HTMLCanvasElement>('.folof-canvas'))), []);
  if (!list.length) return <Note>No other canvas on this page yet (Holo's background counts when it runs).</Note>;
  return <Select label="Canvas" value="" onChange={(v) => { const c = list[Number(v)]; if (c) onPick(c.el, c.label); }} options={[{ value: '', label: 'Pick a canvas' }, ...list.map((c, i) => ({ value: String(i), label: c.label }))]} />;
}

/** The "camera on" mark over the stage, with a stop button, for as long as a camera or screen feed runs. */
function MediaMarks({ player, graph, rev }: { player: React.RefObject<FolofPlayer | null>; graph: Graph; rev: number }) {
  const h = handlesStore.current; void rev;
  const live = graph.nodes.filter((n) => (n.kind === 'camera' || n.kind === 'screen') && h?.map[n.id]);
  if (!live.length) return null;
  return (
    <div className="folof-marks">
      {live.map((n) => (
        <span key={n.id} className="folof-mark"><StatusPill on>{n.kind === 'camera' ? 'camera on' : 'sharing screen'}</StatusPill>
          <PillButton size="sm" danger onClick={() => { h!.set(n.id, null); player.current?.runner.setMedia(n.id, null); }}>Stop</PillButton></span>
      ))}
    </div>
  );
}

// ---- noise gallery ---------------------------------------------------------------------------------------------

function NoiseGallery({ graph, setGraph, setSelected }: { graph: React.RefObject<Graph>; setGraph: (g: Graph) => void; setSelected: (id: string) => void }) {
  const def = nodeDef('noise')!;
  const types = def.params.find((p) => p.id === 'type')!.options!;
  const show = (i: number) => {
    const g: Graph = { v: 1, nodes: [{ id: 'noise1', kind: 'noise', params: { ...Object.fromEntries(def.params.map((p) => [p.id, p.value])), type: i } }, { id: 'out', kind: 'output', params: { level: 1, grain: 0.004, vignette: 0.2 } }], edges: [{ from: 'noise1', to: 'out', port: 0 }], out: 'out' };
    setGraph(g); setSelected('noise1');
  };
  const cur = graph.current.nodes.find((n) => n.kind === 'noise');
  return (
    <div className="folof-noise">
      <div className="folof-row">{types.map((t, i) => <PillButton key={t} size="sm" pressed={cur?.params.type === i} onClick={() => show(i)}>{t}</PillButton>)}</div>
      <div className="folof-noise-list">
        {NOISE.filter((c) => c.id !== 'hash').map((c) => (
          <GlassCard key={c.id} variant="panel">
            <strong>{c.name}</strong>
            <p>{c.line}</p>
            <p className="folof-dim">From: {c.link ? <a href={c.link} target="_blank" rel="noreferrer">{c.credit}</a> : c.credit}</p>
            <CopyButton text={c.glsl} label="Copy GLSL" />
          </GlassCard>
        ))}
      </div>
      <Note>Every chunk is written for folof from the published maths; the sources are linked above and listed in modules/folof/CREDITS.md.</Note>
    </div>
  );
}

// ---- graph editor --------------------------------------------------------------------------------------------------

function GraphEditor({ graph, setGraph, selected, setSelected, errors }: { graph: Graph; setGraph: (g: Graph) => void; selected: string; setSelected: (id: string) => void; errors: Record<string, string> }) {
  const [kind, setKind] = useState('noise');
  const [why, setWhy] = useState<string | null>(null);
  const sel = graph.nodes.find((n) => n.id === selected);
  const order = renderOrder(graph).map((n) => n.id);
  return (
    <div className="folof-graph">
      <div className="folof-row">
        <Select label="Add" value={kind} onChange={setKind} options={NODES.map((d) => ({ value: d.kind, label: `${d.name}${d.experimental ? ' (experimental)' : ''}` }))} />
        <PrimaryButton size="sm" onClick={() => { const r = addNode(graph, kind); setGraph(r.graph); setSelected(r.id); }}>Add node</PrimaryButton>
      </div>
      <p className="folof-dim">{nodeDef(kind)?.line}</p>
      {why ? <Note>{why}</Note> : null}
      <div className="folof-nodes">
        {graph.nodes.map((n) => {
          const def = nodeDef(n.kind)!;
          const ins = inputsOf(graph, n.id, def.inputs.length);
          return (
            <GlassCard key={n.id} variant="panel">
              <div className={`folof-node${n.id === selected ? ' on' : ''}${order.includes(n.id) ? '' : ' loose'}`}>
                <button type="button" className="folof-node-name" onClick={() => setSelected(n.id)} aria-pressed={n.id === selected}>
                  {def.name} <span className="folof-dim">{n.id}{n.id === graph.out ? ' · output' : ''}{order.includes(n.id) ? '' : ' · not connected'}</span>
                </button>
                {errors[n.id] ? <pre className="folof-err">{errors[n.id]}</pre> : null}
                {def.inputs.map((label, port) => (
                  <Select key={port} label={label} value={ins[port] ?? ''} onChange={(v) => {
                    try { setWhy(null); setGraph(v ? connect(graph, v, n.id, port) : disconnect(graph, n.id, port)); } catch (e) { setWhy((e as Error).message); }
                  }} options={[{ value: '', label: 'Nothing (black)' }, ...graph.nodes.filter((m) => m.id !== n.id).map((m) => ({ value: m.id, label: `${nodeDef(m.kind)?.name} (${m.id})` }))]} />
                ))}
                {n.kind === 'shader' ? <TextArea label="GLSL: vec4 node(vec2 uv, vec2 p)" rows={8} value={n.code ?? def.glsl ?? ''} onChange={(v) => { n.code = v; setGraph({ ...graph }); }} /> : null}
                {n.id !== graph.out ? <PillButton size="sm" danger onClick={() => setGraph(removeNode(graph, n.id))}>Remove</PillButton> : null}
              </div>
            </GlassCard>
          );
        })}
      </div>
      {sel ? <p className="folof-dim">Selected: {nodeDef(sel.kind)?.name}. Its controls are in the Controls panel (H shows the panels, Shift+H the clean view).</p> : null}
    </div>
  );
}

/** A quiet readout of what the picture renders at against the canvas, e.g. "Renders 1132×632 of 1132×632 (100%)". */
function Resolution({ player }: { player: FolofPlayer }) {
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const [w, h, cw, ch] = player.resolution;
  const pct = cw ? Math.round((w / cw) * 100) : 100;
  return <span className="folof-res" title={player.quality < 0.99 ? `Stepped down to ${Math.round(player.quality * 100)}% of its usual size: frames ran slow. It tries again on its own.` : 'Render size against the canvas'}>{`Renders ${w}×${h} of ${cw}×${ch} (${pct}%)`}</span>;
}
