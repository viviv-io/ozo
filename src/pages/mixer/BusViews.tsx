// The Mixer page's bus views: Console (a strip per channel and bus of the routing core) and Routing (the matrix, buses,
// output devices, saved JSON, the migration flag, CPU and loudness). Both edit modules/bus through routing().update(),
// so every change ramps or crossfades. maia-ui controls only.
import { useEffect, useMemo, useReducer, useState } from 'react';
import './mixer.css';
import {
  ChannelStrip, CodeBlock, Note, PillButton, PrimaryButton, RoutingMatrix, Select, SendKnobRow, TextField, Toggle, useReducedMotion, type MatrixCell,
} from 'maia-ui';
import {
  busRouted, CpuMeter, dbText, dbToFader, faderToDb, insertTypes, LoudnessMeter, makeNode, MASTER, routing, setBusRouted, type Level, type RouteNode,
} from '../../../modules/bus';
import { pullSpeakersOntoBus } from '../../../modules/bus/pull';

const KIND: Record<RouteNode['kind'], string> = { channel: 'Channel', group: 'Group', aux: 'Aux', master: 'Master' };
/** kerek effects offered straight from the insert picker: a one-slot FX rack, fully wet on aux returns. */
const KEREK = [['reverb', 'Reverb'], ['room', 'Room'], ['delay', 'Delay'], ['bbd', 'wobow BBD delay'], ['cloud', 'Cloud'], ['multitap', 'Multitap'], ['compressor', 'Compressor'], ['drive', 'Drive'], ['filter', 'Filter']] as const;
const kerekState = (type: string, aux: boolean) => ({ version: 1, slots: [{ id: 's1', type, on: true, mix: aux ? 1 : 0.35, params: {} }] });
const insertLabel = (i: { type: string; state?: unknown }) => {
  const slots = (i.state as { slots?: { type: string }[] } | undefined)?.slots;
  return i.type === 'fx.rack' ? (slots?.length ? `kerek ${slots.map((x) => x.type).join('+')}` : 'kerek') : i.type;
};
const err = (e: unknown) => (e as Error).message;

function useRouter() {
  const r = routing();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => r.subscribe(tick), [r]);
  return r;
}

/** Levels for every node, read per frame (or once a second under Reduce Motion: still readings, no animation). */
function useLevels(ids: readonly string[]): Record<string, Level> {
  const r = routing();
  const still = useReducedMotion();
  const [lv, setLv] = useState<Record<string, Level>>({});
  const key = ids.join('|');
  useEffect(() => {
    let raf = 0, t: ReturnType<typeof setInterval> | null = null, alive = true;
    const read = () => { const o: Record<string, Level> = {}; for (const id of ids) o[id] = r.level(id); setLv(o); };
    if (still) t = setInterval(read, 1000);
    else { const loop = () => { if (!alive) return; read(); raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); }
    return () => { alive = false; cancelAnimationFrame(raf); if (t) clearInterval(t); };
  }, [key, still]);
  return lv;
}

function useDevices(refresh = 0) {
  const [list, setList] = useState<{ id: string; label: string }[]>([]);
  const [msg, setMsg] = useState('');
  const load = async (ask = false) => {
    try {
      const md = navigator.mediaDevices;
      if (ask) { const s = await md.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); }
      const all = (await md.enumerateDevices()).filter((d) => d.kind === 'audiooutput' && !!d.deviceId && d.deviceId !== 'communications');
      setList(all.map((d) => ({ id: d.deviceId, label: d.label })));
      setMsg(all.length && all.every((d) => !d.label) ? 'Device names are hidden until you allow audio once.' : '');
    } catch (e) { setMsg(err(e)); }
  };
  useEffect(() => { void load(); }, [refresh]);
  return { list, msg, ask: () => load(true) };
}

function OutputPick({ node, refresh }: { node: RouteNode; refresh: number }) {
  const r = routing();
  const dev = useDevices(refresh);
  const opts = [{ value: '', label: node.kind === 'master' ? 'Default output' : 'No device' },
    ...dev.list.filter((d) => d.id !== 'default').map((d, i) => ({ value: d.id, label: d.label || `Output ${i + 1}` }))];
  if (node.device && !opts.some((o) => o.value === node.device)) opts.push({ value: node.device, label: node.deviceLabel ?? 'Saved device (not connected)' });
  return (
    <>
      <Select label={`${node.name} device`} layout="bare" value={node.device ?? ''} options={opts}
        onChange={(v) => r.update((g) => g.set(node.id, { device: v || null, deviceLabel: opts.find((o) => o.value === v)?.label }))} />
    </>
  );
}

export function ConsoleView() {
  const r = useRouter();
  const still = useReducedMotion();
  const nodes = r.graph.nodes;
  const order = [...nodes.filter((n) => n.kind === 'channel'), ...nodes.filter((n) => n.kind === 'group' || n.kind === 'aux'), ...nodes.filter((n) => n.kind === 'master')];
  const lv = useLevels(order.map((n) => n.id));
  const [sel, setSel] = useState<string>(MASTER);
  const buses = r.graph.buses;
  const types = insertTypes();
  const [names, setNames] = useState(0);
  const askNames = async () => { try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); } catch { /* refused */ } setNames((x) => x + 1); };
  return (
    <>
      <div className="row" style={{ gap: 8 }}>
        <PrimaryButton size="sm" onClick={() => void r.resume()}>{r.ctx.state === 'running' ? 'Audio on' : 'Start audio'}</PrimaryButton>
        <PillButton size="sm" onClick={() => void askNames()} title="Browsers hide output device names until audio is allowed once">Show device names</PillButton>
      </div>
      {!r.graph.channels.length && <Note>No sources are on the bus yet. Turn on “Route sources through the bus” in Routing, then play an instrument, Generate or a song’s stems: each shows up here as a channel.</Note>}
      <div className="bus-console">
        {order.map((n) => {
          const outs = [{ value: '', label: 'No output' }, ...buses.filter((b) => b.id !== n.id).map((b) => ({ value: b.id, label: b.name, disabled: !r.graph.canRoute(n.id, b.id).ok && n.out !== b.id }))];
          return (
            <ChannelStrip key={n.id} name={n.name} kind={n.source && n.kind === 'channel' ? n.source : KIND[n.kind]} level={lv[n.id] ?? null} still={still}
              selected={sel === n.id} onSelect={() => setSel(n.id)} warning={r.deviceError(n.id) ?? undefined}
              fader={{ value: dbToFader(n.db), min: 0, max: 1, step: 0.002, defaultValue: dbToFader(0), display: dbText(n.db), onChange: (t) => r.update((g) => g.set(n.id, { db: faderToDb(t) })) }}
              pan={{ value: n.pan, onChange: (v) => r.update((g) => g.set(n.id, { pan: v })) }}
              mute={{ on: n.mute, onChange: (on) => r.update((g) => g.set(n.id, { mute: on })) }}
              solo={n.kind === 'master' ? undefined : { on: n.solo, onChange: (on) => r.update((g) => g.set(n.id, { solo: on })) }}
              inserts={<div className="bus-inserts">
                {n.inserts.map((i) => (
                  <PillButton key={i.id} size="sm" pressed={i.on} title={`${types.find((t) => t.type === i.type)?.name ?? i.type}${types.some((t) => t.type === i.type) ? '' : ' (not on this machine: passed through)'}. Click to bypass.`}
                    onClick={() => r.update((g) => { const s = g.get(n.id)!.inserts.find((x) => x.id === i.id)!; s.on = !s.on; })}>{insertLabel(i)}</PillButton>
                ))}
                {sel === n.id && n.inserts.length > 0 && <PillButton size="sm" danger title="Remove the last insert" aria-label={`Remove the last insert from ${n.name}`} onClick={() => r.update((g) => g.removeInsert(n.id, n.inserts.at(-1)!.id))}>−</PillButton>}
                {sel === n.id && <Select label={`Add an insert to ${n.name}`} layout="bare" value="" options={[{ value: '', label: '+ insert' }, ...types.map((t) => ({ value: t.type, label: t.name })),
                    ...(types.some((t) => t.type === 'fx.rack') ? KEREK.map(([k, label]) => ({ value: `kerek:${k}`, label: `kerek: ${label}` })) : [])]}
                  onChange={(t) => t && r.update((g) => (t.startsWith('kerek:') ? g.addInsert(n.id, 'fx.rack', kerekState(t.slice(6), n.kind === 'aux')) : g.addInsert(n.id, t)))} />}
              </div>}
              sends={n.kind === 'master' && !n.sends.length ? undefined : <SendKnobRow label={`${n.name} sends`} min={-60} max={6} step={0.5} defaultValue={-12} format={(v) => (v <= -60 ? '-inf' : `${Math.round(v)}`)}
                sends={n.sends.map((s) => ({ id: s.to, label: r.graph.get(s.to)?.name ?? s.to, value: Math.max(-60, s.db), pre: s.pre, on: s.on }))}
                onChange={(to, v) => r.update((g) => g.send(n.id, to, { db: v <= -60 ? -90 : v }))} onPre={(to, pre) => r.update((g) => g.send(n.id, to, { pre }))} empty="" />}
              output={<>
                {n.kind !== 'master' && <Select label={`${n.name} output`} layout="bare" value={n.out ?? ''} options={outs} onChange={(v) => { try { r.update((g) => g.route(n.id, v || null)); } catch (e) { alert(err(e)); } }} />}
                {n.kind !== 'channel' && <OutputPick node={n} refresh={names} />}
              </>} />
          );
        })}
      </div>
    </>
  );
}

function Meters() {
  const r = routing();
  const still = useReducedMotion();
  const loud = useMemo(() => new LoudnessMeter(r), [r]);
  const cpu = useMemo(() => new CpuMeter(r.ctx), [r]);
  useEffect(() => () => cpu.dispose(), [cpu]);
  const [v, setV] = useState({ m: -Infinity, s: -Infinity, load: null as number | null, drift: 0, lim: 0 });
  useEffect(() => {
    const t = setInterval(() => { const l = loud.read(); const c = cpu.read(); setV({ m: l.momentary, s: l.shortTerm, load: c.load, drift: c.drift, lim: r.limiting }); }, still ? 1000 : 250);
    return () => clearInterval(t);
  }, [still]);
  const f = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '−∞');
  return (
    <div className="row bus-readouts mono" role="status" aria-live="off">
      <span title="Approximate BS.1770 momentary loudness of the master">Loudness {f(v.m)} LUFS (M)</span>
      <span title="Average of the last 3 seconds">{f(v.s)} LUFS (S)</span>
      <span title="Master limiter gain reduction">Limiter {v.lim.toFixed(1)} dB</span>
      <span title={v.load === null ? 'This browser doesn’t report audio load; the audio clock’s drift against the wall clock shows dropouts instead' : 'The browser’s render capacity'}>
        CPU {v.load === null ? `n/a, clock drift ${(v.drift * 1000).toFixed(0)} ms/s` : `${Math.round(v.load * 100)}%`}
      </span>
      <span>Context {r.ctx.state}, {r.ctx.sampleRate} Hz</span>
    </div>
  );
}

export function RoutingView() {
  const r = useRouter();
  const [flag, setFlag] = useState(busRouted());
  const [name, setName] = useState('');
  const [json, setJson] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const g = r.graph;
  const rows = [...g.channels, ...g.buses.filter((b) => b.kind !== 'master'), ...g.buses.filter((b) => b.kind === 'master')]
    .map((n) => ({ id: n.id, label: n.name, group: n.kind === 'channel' ? 'Sources' : 'Buses' }));
  const cols = g.buses.map((n) => ({ id: n.id, label: n.name, group: KIND[n.kind] }));
  const cell = (row: string, col: string): MatrixCell | null => {
    const n = g.get(row)!;
    if (n.out === col) return { kind: 'out' };
    const s = n.sends.find((x) => x.to === col);
    if (s) return { kind: 'send', level: Math.max(0, (Math.max(-60, s.db) + 60) / 66), pre: s.pre, on: s.on };
    if (g.get(col)?.keys.some((k) => k.key === row)) return { kind: 'key' };
    return null;
  };
  const allowed = (row: string, col: string): true | string => {
    const n = g.get(row)!;
    if (n.out === col) return true;
    const v = g.canRoute(row, col, n.kind === 'master' || g.get(col)?.kind === 'aux' ? 'send' : 'out');
    return v.ok ? true : v.reason;
  };
  const act = (f: () => void) => { try { setProblem(''); f(); } catch (e) { setProblem(err(e)); } };
  // A click: aux columns and anything from the master toggle a send; group and master columns set the output.
  const toggle = (row: string, col: string) => act(() => r.update((gr) => {
    const n = gr.get(row)!, c = gr.get(col)!;
    if (n.sends.some((s) => s.to === col)) { gr.unsend(row, col); return; }
    if (n.out === col) { gr.route(row, null); return; }
    if (c.kind === 'aux' || n.kind === 'master') gr.send(row, col);
    else gr.route(row, col);
  }));
  const moveRoute = (row: string, from: string, to: string) => act(() => r.update((gr) => {
    const n = gr.get(row)!;
    if (n.out === from) { gr.route(row, to); return; }
    const s = n.sends.find((x) => x.to === from);
    if (s) { gr.unsend(row, from); gr.send(row, to, { db: s.db, pre: s.pre, on: s.on }); }
  }));
  const [focus, setFocus] = useState<[string, string] | null>(null);
  const fn = focus ? g.get(focus[0]) : null, fs = fn?.sends.find((s) => s.to === focus![1]);
  const keyed = g.nodes.flatMap((n) => n.inserts.filter((i) => insertTypes().find((t) => t.type === i.type)?.keyed).map((i) => ({ n, i })));
  return (
    <>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <Toggle label="Route sources through the bus" description="Instruments already playing move onto the bus now. Generate, the shared player and the Mixer’s stems follow for engines started after this." checked={flag} onChange={(on) => { if (on) pullSpeakersOntoBus(); else setBusRouted(false); setFlag(on); }} />
        <PrimaryButton size="sm" onClick={() => void r.resume()}>{r.ctx.state === 'running' ? 'Audio on' : 'Start audio'}</PrimaryButton>
      </div>
      <Meters />
      <RoutingMatrix label="Routing matrix" rows={rows} cols={cols} cell={cell} allowed={allowed} onToggle={toggle} onMove={moveRoute} onFocusCell={(a, b) => setFocus([a, b])} />
      {problem && <Note>{problem}</Note>}
      {fn && fs && (
        <div className="row" style={{ gap: 12 }}>
          <SendKnobRow label={`${fn.name} send`} min={-60} max={6} step={0.5} defaultValue={-12} format={(v) => `${Math.round(v)} dB`}
            sends={[{ id: fs.to, label: `${fn.name} → ${g.get(fs.to)?.name}`, value: Math.max(-60, fs.db), pre: fs.pre, on: fs.on }]}
            onChange={(to, v) => r.update((gr) => gr.send(fn.id, to, { db: v }))} onPre={(to, pre) => r.update((gr) => gr.send(fn.id, to, { pre }))} />
          <PillButton size="sm" pressed={fs.on} onClick={() => r.update((gr) => gr.send(fn.id, fs.to, { on: !fs.on }))}>{fs.on ? 'On' : 'Off'}</PillButton>
        </div>
      )}
      <h3>Sidechain</h3>
      {!keyed.length && <Note>Add a “Duck (sidechain)” insert to a channel or bus in the Console, then pick its key here.</Note>}
      {keyed.map(({ n, i }) => (
        <Select key={`${n.id}:${i.id}`} label={`${n.name}: ${i.type} keyed by`} value={n.keys.find((k) => k.insert === i.id)?.key ?? ''}
          options={[{ value: '', label: 'No key' }, ...g.nodes.filter((x) => x.id !== n.id).map((x) => ({ value: x.id, label: x.name, disabled: !g.canRoute(x.id, n.id, 'key').ok }))]}
          onChange={(k) => act(() => r.update((gr) => (k ? gr.keyIn(n.id, i.id, k) : gr.unkey(n.id, i.id))))} />
      ))}
      <h3>Buses</h3>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <TextField label="New bus name" value={name} onChange={setName} placeholder="Drums" />
        {(['group', 'aux'] as const).map((k) => (
          <PillButton key={k} size="sm" disabled={!name.trim()} onClick={() => act(() => {
            let id = `bus:${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`; while (g.has(id)) id += '-2';
            r.update((gr) => gr.add(makeNode(id, k, name.trim()))); setName('');
          })}>Add {k === 'group' ? 'group' : 'aux return'}</PillButton>
        ))}
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {g.buses.filter((b) => b.kind !== 'master').map((b) => (
          <PillButton key={b.id} size="sm" danger onClick={() => { if (confirm(`Remove the ${b.name} bus? What feeds it goes to the master.`)) r.update((gr) => gr.remove(b.id)); }}>Remove {b.name}</PillButton>
        ))}
      </div>
      <h3>Saved routing</h3>
      <Note>Saved on this machine as you go. Copy it into a project or patch (its <code>routing</code> field), or paste one in to load it; sources stay mounted and every path crossfades.</Note>
      <div className="row" style={{ gap: 8 }}>
        <PillButton size="sm" onClick={() => setJson(JSON.stringify(g.toJSON(), null, 2))}>Show JSON</PillButton>
        <PillButton size="sm" onClick={() => { const t = prompt('Paste routing JSON'); if (t) act(() => r.load(JSON.parse(t))); }}>Load JSON</PillButton>
        {json && <PillButton size="sm" onClick={() => setJson(null)}>Hide</PillButton>}
      </div>
      {json && <CodeBlock label="Routing JSON">{json}</CodeBlock>}
    </>
  );
}
