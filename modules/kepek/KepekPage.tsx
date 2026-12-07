// welew (code name kepek), ozo's gravity-well sequencer (route #/kepek, standalone /modules/kepek/demo.html). Drop engines into a funnel
// as coins: each orbits, falls inward and spins faster, and every gate (spoke) it crosses plays a note. Rings set the
// subdivision (5, 7, 9, 11 for odd meters), time runs free (gravity), locked to the grid or a blend, and the centre
// loops, vanishes, merges or swallows coins into a second well. Step components, parameter locks, per-ring speed, song
// chains and a motion lane (visual events) on top. Every control is maia-ui's; the well is maia-ui's OrbitField.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Collapsible, ControlGrid, CopyButton, GlassCard, NumberField, OrbitField, type OrbitFieldDrop, type OrbitFieldFlash, type OrbitFieldWell,
  OrbitTray, PaneGroup, Param, PillButton, PlayButton, SectionHeading, Segmented, Select, StatusPill, Toggle,
} from 'maia-ui';
import { CaptureBar } from '../capture/CaptureBar';
import { useCapture } from '../capture/useCapture';
import { INSTRUMENTS, instrumentById } from '../instruments/registry';
import { kepekMidi } from './midi';
import { PRESETS, presetState } from './presets';
import { KepekRuntime, SLICES } from './runtime';
import {
  type CentreRule, type Coin, type GateRule, type KepekState, type MotionKind, type PitchFrom, type Ring, type TimeMode, MOTION_TARGET, SCALES,
  gateAngles, gateCount, normalise, readout, ringLabel,
} from './well';
import './kepek.css';

const HOLO = { stops: ['#7cf3ff', '#a99bff', '#ff8fd6', '#ffd59a'], funnel: '#6d3bd8' } as const;
const SAVE = 'ozo:kepek:v1';
const MOTION_TOKEN = '@motion:';

const TOKENS = [
  ...INSTRUMENTS.map((d, i) => ({ value: d.id, label: d.name, hint: d.subtitle, hue: i / INSTRUMENTS.length })),
  { value: SLICES, label: 'tumut break', hint: "tumut's break, one slice per gate", hue: 0.93 },
  { value: `${MOTION_TOKEN}colour`, label: 'motion: colour', hint: 'A motion lane: sends colour changes to the visuals', hue: 0.5 },
  { value: `${MOTION_TOKEN}scene`, label: 'motion: scene', hint: 'A motion lane: sends scene changes to the visuals', hue: 0.7 },
];
const targetName = (id: string) => (id === SLICES ? 'tumut break' : id === MOTION_TARGET ? 'motion' : instrumentById(id)?.name ?? id);
const hueOf = (id: string) => TOKENS.find((t) => t.value === id)?.hue ?? 0.3;

function loadSaved(): KepekState {
  try { const s = localStorage.getItem(SAVE); if (s) return normalise(JSON.parse(s)); } catch { /* fresh */ }
  return presetState(PRESETS[0]!.name);
}

function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const opt = <T extends string>(v: T, label = String(v)) => ({ value: v, label });
const SPEEDS = ['0.25', '0.5', '0.75', '1', '1.5', '2', '3', '4'] as const;
const DENS = ['2', '4', '8', '16'] as const;

export default function KepekPage() {
  const [state, setState] = useState<KepekState>(loadSaved);
  const [preset, setPreset] = useState(PRESETS[0]!.name);
  const [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState('');
  const [armed, setArmed] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [drawGates, setDrawGates] = useState(false);
  const [wellIx, setWellIx] = useState(0);
  const [ringIx, setRingIx] = useState(0);
  const [gateIx, setGateIx] = useState(0);
  const [midiBars, setMidiBars] = useState(8);
  const [read, setRead] = useState('');
  const rt = useRef<KepekRuntime | null>(null);
  const flashes = useRef<OrbitFieldFlash[]>([]);
  const serial = useRef(0);

  // Remember the last state on this machine.
  useEffect(() => { try { localStorage.setItem(SAVE, JSON.stringify(state)); } catch { /* full */ } }, [state]);
  useEffect(() => () => rt.current?.dispose(), []);

  const runtime = useCallback((): KepekRuntime => {
    if (!rt.current) {
      rt.current = new KepekRuntime(state, {
        status: setStatus,
        flash: (f) => {
          const st = rt.current!.state, w = st.wells[f.well], ring = w?.rings[f.ring];
          const angle = ring && f.gate >= 0 ? gateAngles(ring)[f.gate] ?? 0 : 0;
          const due = performance.now() + (f.at - rt.current!.ctx.currentTime) * 1000;
          if (f.gate >= 0) flashes.current.push({ well: f.well, ring: f.ring, angle, t: due, hue: hueOf(f.target) });
          if (flashes.current.length > 96) flashes.current.splice(0, flashes.current.length - 96);
        },
      });
    }
    return rt.current;
  }, [state]);

  // One place every change goes through: the page's state, and the running well (without restarting it).
  const change = (f: (s: KepekState) => KepekState) => setState((s) => { const n = normalise(f(s)); rt.current?.update(n); return n; });
  const setWell = (p: Partial<KepekState['wells'][number]>) => change((s) => ({ ...s, wells: s.wells.map((w, i) => (i === wellIx ? { ...w, ...p } : w)) }));
  const setRing = (p: Partial<Ring>) => change((s) => ({ ...s, wells: s.wells.map((w, i) => (i === wellIx ? { ...w, rings: w.rings.map((r, j) => (j === ringIx ? { ...r, ...p } : r)) } : w)) }));
  const setRule = (p: Partial<GateRule> | null) => {
    const r = state.wells[wellIx]?.rings[ringIx];
    if (!r) return;
    const rules = { ...(r.rules ?? {}) };
    if (p === null) delete rules[gateIx]; else rules[gateIx] = { ...(rules[gateIx] ?? {}), ...p };
    setRing({ rules });
  };
  const setCoin = (id: string, p: Partial<Coin>) => change((s) => ({ ...s, coins: s.coins.map((c) => (c.id === id ? { ...c, ...p } : c)) }));

  const toggle = async () => {
    const r = runtime();
    if (r.running) { r.stop(); setPlaying(false); return; }
    setStatus('Starting…');
    await r.start();
    setPlaying(true);
    setStatus('');
  };

  const loadPreset = (name: string) => {
    setPreset(name);
    const st = presetState(name);
    setState(normalise(st));
    setSelected(null); setWellIx(0); setRingIx(0); setGateIx(0);
    if (rt.current) rt.current.load(st);
  };

  const onDrop = (d: OrbitFieldDrop) => {
    const motion = d.payload.startsWith(MOTION_TOKEN) ? (d.payload.slice(MOTION_TOKEN.length) as MotionKind) : undefined;
    const target = motion ? (state.coins[0]?.target ?? INSTRUMENTS[0]!.id) : d.payload;
    // A flick sets the speed (turns per second to laps per bar) and adds to the fall; a still drop gets one lap a bar.
    const flicked = Math.abs(d.spin) > 0.05;
    const speed = flicked ? Math.min(16, Math.max(0.1, (Math.abs(d.spin) * 240) / state.bpm)) : 1;
    const coin: Coin = {
      id: `${motion ? 'motion' : target}-${++serial.current}-${Date.now() % 10000}`, target, r: Math.max(0.12, d.r), theta: d.theta, speed,
      mass: 1, fall: Math.min(2, Math.max(0, 0.15 + Math.max(0, d.fall) * 0.5)), well: d.well, ...(motion ? { motion } : {}),
    };
    setState((s) => normalise({ ...s, coins: [...s.coins, coin] }));
    setSelected(coin.id);
    setArmed(null);
    void runtime().drop(coin);
  };

  const removeCoin = (id: string) => { rt.current?.remove(id); setState((s) => ({ ...s, coins: s.coins.filter((c) => c.id !== id) })); setSelected(null); };

  const onGate = ({ well, ring, angle }: { well: number; ring: number; angle: number }) => {
    const r = state.wells[well]?.rings[ring];
    if (!r) return;
    const base = r.angles?.length ? [...r.angles] : gateAngles({ ...r, offset: 0 });
    const n = state.time === 'gravity' ? 64 : Math.max(16, r.grid ?? gateCount(r));
    const snapped = (((Math.round(angle * n) / n) % 1) + 1) % 1;
    const near = base.findIndex((a) => Math.min(Math.abs(a - snapped), 1 - Math.abs(a - snapped)) < 0.6 / n);
    if (near >= 0) base.splice(near, 1); else base.push(snapped);
    if (!base.length) return;
    setWellIx(well); setRingIx(ring);
    change((s) => ({ ...s, wells: s.wells.map((w, i) => (i === well ? { ...w, rings: w.rings.map((x, j) => (j === ring ? { ...x, angles: base.sort((a, b) => a - b), offset: 0 } : x)) } : w)) }));
  };

  // The well, as the field draws it.
  const fieldWells = useMemo<OrbitFieldWell[]>(() => state.wells.map((w, wi) => ({
    hole: w.hole, wormhole: w.centre === 'wormhole', label: state.wells.length > 1 ? `well ${wi + 1}${w.target ? `: ${targetName(w.target)}` : ''}` : undefined,
    rings: w.rings.map((r) => ({ outer: r.outer, gates: gateAngles(r), label: `${r.motion ? 'motion ' : ''}${ringLabel(r)}` })),
  })), [state.wells, state.coins.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const bodies = useCallback(() => {
    const r = rt.current;
    if (!r) {
      return state.coins.map((c) => ({ id: c.id, well: c.well ?? 0, r: c.r, theta: c.theta, hue: hueOf(c.motion ? `${MOTION_TOKEN}${c.motion}` : c.target), size: Math.sqrt(c.mass), label: targetName(c.target) }));
    }
    const b = r.running ? r.beatNow() : 0;
    return r.source.engine.positions(b).map((p) => ({ id: p.id, well: p.well, r: p.r, theta: p.theta, hue: hueOf(p.target.split('+')[0]!), size: Math.sqrt(p.mass), glow: Math.min(1, Math.log2(Math.max(1, p.spin)) / 4), label: p.target.split('+').map(targetName).join(' + ') }));
  }, [state.coins]);

  // The readout: the effective meters and the polymeter cycle, four times a second at most.
  useEffect(() => {
    const tick = () => setRead(readout(state, bodies()).text + (rt.current?.running && rt.current.source.engine.chained ? ` · section ${rt.current.source.engine.section.index + 1} of ${state.chain!.length}` : ''));
    tick();
    if (!playing) return;
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [state, playing, bodies]);

  const cap = useCapture({
    tool: 'kepek',
    // capture keeps a fixed number of sources (a hook dependency list): the first four engines in use, padded
    sources: Array.from({ length: 4 }, (_, i) => { const id = [...new Set([...state.coins.map((c) => c.target), ...state.wells.map((w) => w.target ?? '')])].filter(Boolean)[i]; return id ? rt.current?.engine(id) ?? null : null; }),
    describe: () => ({
      source: { id: 'kepek', name: 'welew' }, tool: 'kepek', tempo: state.bpm,
      preset: `${preset} · seed ${state.seed} · ${state.time} · state ${JSON.stringify(state)}`,
      changed: { seed: state.seed, morph: state.morph, coins: state.coins.length },
      tags: ['welew', 'sequencer', state.time],
    }),
  });

  const well = state.wells[Math.min(wellIx, state.wells.length - 1)]!;
  const ring = well.rings[Math.min(ringIx, well.rings.length - 1)];
  const rule = ring?.rules?.[gateIx] ?? {};
  const coin = state.coins.find((c) => c.id === selected) ?? null;
  const lockParams = useMemo(() => {
    const e = coin ? rt.current?.engine(coin.target) : state.coins[0] ? rt.current?.engine(state.coins[0].target) : undefined;
    return e?.params.filter((p) => !p.options) ?? [];
  }, [coin, state.coins, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  const lockId = Object.keys(rule.locks ?? {})[0] ?? '';
  const lockSpec = lockParams.find((p) => p.id === lockId);
  const p = presetBy(preset);

  return (
    <div className="kepek">
      <GlassCard variant="panel" className="kepek-head">
        <div className="kepek-title">
          <h2>welew</h2>
          <span>gravity-well sequencer</span>
        </div>
        <div className="kepek-transport">
          <PlayButton playing={playing} onClick={() => void toggle()} stopKind="stop" />
          <Select label="Preset" value={preset} options={PRESETS.map((x) => opt(x.name))} onChange={loadPreset} />
          <NumberField label="Tempo" value={state.bpm} min={20} max={400} onChange={(v) => { change((s) => ({ ...s, bpm: v })); rt.current?.setTempo(v); }} />
          <NumberField label="Seed" value={state.seed} min={0} max={99999} onChange={(v) => change((s) => ({ ...s, seed: v }))} />
          <Segmented label="Time" value={state.time} options={[opt<TimeMode>('gravity', 'Gravity'), opt<TimeMode>('locked', 'Locked'), opt<TimeMode>('morph', 'Morph')]} onChange={(v) => change((s) => ({ ...s, time: v }))} />
          {state.time === 'morph' && <Param label="Gravity to grid" value={state.morph} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => change((s) => ({ ...s, morph: v }))} />}
        </div>
        <p className="kepek-readout" role="status" aria-live="polite"><StatusPill on={playing}>{read}</StatusPill>{status ? <span className="kepek-status">{status}</span> : null}</p>
        {p ? <p className="kepek-about">{p.about} <em>Listen for:</em> {p.listen}</p> : null}
      </GlassCard>

      <div className="kepek-main">
        <div className="kepek-field">
          <OrbitTray label="Engines to drop in" tokens={TOKENS} armed={armed} onArm={setArmed} palette={HOLO} />
          <OrbitField label="The well" wells={fieldWells} bodies={bodies} flashes={() => flashes.current} live={playing} height={460} palette={HOLO}
            selected={selected} onSelect={setSelected} armed={armed} onDrop={onDrop} drawGates={drawGates} onGate={onGate}
caption={armed ? `Press in the well and flick to drop ${targetName(armed.startsWith(MOTION_TOKEN) ? MOTION_TARGET : armed)}: the flick sets its speed.` : drawGates ? 'Click a ring to add a gate, or click a gate to take it away.' : 'Drag an engine into the well, or press one and then flick in the well.'} />
          <div className="kepek-row">
            <Toggle label="Draw gates" description="Click rings to add or take away gates" checked={drawGates} onChange={setDrawGates} />
            <NumberField label="MIDI bars" value={midiBars} min={1} max={256} onChange={setMidiBars} />
            <PillButton size="sm" onClick={() => download(kepekMidi(state, midiBars), `welew ${preset} seed ${state.seed}.mid`)}>Export MIDI</PillButton>
            <CopyButton text={JSON.stringify(state)} label="Copy state" />
            <PillButton size="sm" onClick={() => rt.current?.panic()}>All notes off</PillButton>
          </div>
          {state.coins.some((c) => c.target === SLICES) && (
            <p className="kepek-note">Break slices: {rt.current?.sliceLabel() ?? "the break builder's last break (Send to lupul), or tumut's jungle break"}. Make one in <a href="/modules/synths/drums/breaks.html">tumut breaks</a>.</p>
          )}
        </div>

        <div className="kepek-side">
          {coin && (
            <PaneGroup title={`Coin: ${coin.motion ? `motion (${coin.motion})` : targetName(coin.target)}`}>
              {!coin.motion && <Select label="Engine" value={coin.target} options={[...INSTRUMENTS.map((d) => opt(d.id, d.name)), opt(SLICES, 'tumut break')]} onChange={(v) => setCoin(coin.id, { target: v })} />}
              {coin.motion && <Select label="Motion" value={coin.motion} options={(['scene', 'colour', 'shape', 'intensity'] as MotionKind[]).map((m) => opt(m))} onChange={(v) => setCoin(coin.id, { motion: v })} />}
              <ControlGrid columns={2}>
                <Param label="Start radius" value={coin.r} min={0.1} max={1} step={0.01} onChange={(v) => setCoin(coin.id, { r: v })} />
                <Param label="Speed" value={coin.speed} min={0.05} max={8} step={0.05} unit=" laps/bar" onChange={(v) => setCoin(coin.id, { speed: v })} />
                <Param label="Mass" value={coin.mass} min={0.25} max={4} step={0.05} onChange={(v) => setCoin(coin.id, { mass: v })} />
                <Param label="Fall" value={coin.fall} min={0} max={2} step={0.01} unit=" r/bar" onChange={(v) => setCoin(coin.id, { fall: v })} />
                <Param label="Transpose" value={coin.transpose ?? 0} min={-24} max={24} step={1} onChange={(v) => setCoin(coin.id, { transpose: v })} />
              </ControlGrid>
              <Select label="At the centre" value={coin.centre ?? 'well'} options={[opt('well', "The well's rule"), opt('loop'), opt('vanish'), opt('wormhole'), opt('merge')]} onChange={(v) => setCoin(coin.id, { centre: v === 'well' ? undefined : (v as CentreRule) })} />
              <p className="kepek-note">Settings take effect when the coin is next dropped or the well restarts.</p>
              <PillButton size="sm" danger onClick={() => removeCoin(coin.id)}>Take it out</PillButton>
            </PaneGroup>
          )}

          <PaneGroup title="The well">
            {state.wells.length > 1 && <Segmented label="Well" value={String(wellIx)} options={state.wells.map((_, i) => opt(String(i), `Well ${i + 1}`))} onChange={(v) => { setWellIx(Number(v)); setRingIx(0); }} />}
            <Segmented label="At the centre" value={well.centre} options={[opt<CentreRule>('loop', 'Loop'), opt<CentreRule>('vanish', 'Vanish'), opt<CentreRule>('wormhole', 'Wormhole'), opt<CentreRule>('merge', 'Merge')]} onChange={(v) => setWell({ centre: v })} />
            <Select label="Pitch from" value={well.pitchFrom} options={[opt<PitchFrom>('ring', 'Ring'), opt<PitchFrom>('gate', 'Gate'), opt<PitchFrom>('scale', 'Scale (depth)'), opt<PitchFrom>('coin', "Coin's notes")]} onChange={(v) => setWell({ pitchFrom: v })} />
            <Select label="Scale" value={well.scale} options={Object.keys(SCALES).map((k) => opt(k))} onChange={(v) => setWell({ scale: v })} />
            <ControlGrid columns={2}>
              <Param label="Root" value={well.root} min={24} max={96} step={1} onChange={(v) => setWell({ root: v })} />
              <Param label="Kepler" value={well.kepler} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setWell({ kepler: v })} />
              <Param label="Hole" value={well.hole} min={0.02} max={0.3} step={0.01} onChange={(v) => setWell({ hole: v })} />
              <Param label="Note length" value={well.gate} min={0.05} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setWell({ gate: v })} />
              <Param label="Rate cap" value={well.maxRate} min={0.5} max={32} step={0.5} unit="/beat" onChange={(v) => setWell({ maxRate: v })} />
            </ControlGrid>
            <Segmented label="Past the cap" value={well.capMode} options={[opt('roll', 'Roll'), opt('drone', 'Drone')]} onChange={(v) => setWell({ capMode: v })} />
            <Select label="Every coin plays on" value={well.target ?? ''} options={[opt('', "Each coin's own engine"), ...INSTRUMENTS.map((d) => opt(d.id, d.name)), opt(SLICES, 'tumut break')]} onChange={(v) => setWell({ target: v || undefined })} />
            <div className="kepek-row">
              {state.wells.length < 2 && <PillButton size="sm" onClick={() => change((s) => ({ ...s, wells: [...s.wells, { ...s.wells[0]!, centre: 'wormhole' }], ...{} }))}>Add a second well</PillButton>}
              {state.wells.length > 1 && <PillButton size="sm" onClick={() => { change((s) => ({ ...s, wells: s.wells.slice(0, 1), coins: s.coins.map((c) => ({ ...c, well: 0 })) })); setWellIx(0); }}>One well</PillButton>}
            </div>
          </PaneGroup>

          {ring && (
            <PaneGroup title={`Ring ${ringIx + 1}: ${ringLabel(ring)}`}>
              <Segmented label="Ring" value={String(ringIx)} options={well.rings.map((_, i) => opt(String(i), String(i + 1)))} onChange={(v) => { setRingIx(Number(v)); setGateIx(0); }} />
              <ControlGrid columns={2}>
                <Param label="Gates" value={gateCount(ring)} min={1} max={64} step={1} onChange={(v) => setRing({ gates: v, angles: undefined })} />
                <Param label="Edge" value={ring.outer} min={0.1} max={1} step={0.01} onChange={(v) => setRing({ outer: v })} />
                <Param label="Beats in the bar" value={ring.meter.num} min={1} max={32} step={1} onChange={(v) => setRing({ meter: { ...ring.meter, num: v } })} />
                <Param label="Bars a lap" value={ring.lapBars} min={0.25} max={16} step={0.25} onChange={(v) => setRing({ lapBars: v })} />
                <Param label="Note" value={ring.note} min={0} max={127} step={1} onChange={(v) => setRing({ note: v })} />
                <Param label="Chance" value={ring.chance ?? 1} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setRing({ chance: v })} />
              </ControlGrid>
              <Select label="Beat" value={String(ring.meter.den) as (typeof DENS)[number]} options={DENS.map((d) => opt(d, `1/${d}`))} onChange={(v) => setRing({ meter: { ...ring.meter, den: Number(v) } })} />
              <Select label="Lap speed" value={(SPEEDS.find((x) => Number(x) === (ring.speed ?? 1)) ?? '1') as (typeof SPEEDS)[number]} options={SPEEDS.map((x) => opt(x, `${x}x`))} onChange={(v) => setRing({ speed: Number(v) })} />
              <Select label="Lane" value={ring.motion ?? 'notes'} options={[opt('notes', 'Notes'), opt('scene', 'Motion: scene'), opt('colour', 'Motion: colour'), opt('shape', 'Motion: shape'), opt('intensity', 'Motion: intensity')]} onChange={(v) => setRing({ motion: v === 'notes' ? undefined : (v as MotionKind) })} />
              <div className="kepek-row">
                {well.rings.length < 8 && <PillButton size="sm" onClick={() => setWell({ rings: [...well.rings, { ...ring, outer: Math.max(well.hole + 0.05, (well.rings[well.rings.length - 1]!.outer + well.hole) / 2), rules: undefined }] })}>Add a ring</PillButton>}
                {well.rings.length > 1 && <PillButton size="sm" onClick={() => { setWell({ rings: well.rings.filter((_, i) => i !== ringIx) }); setRingIx(0); }}>Remove this ring</PillButton>}
              </div>

              <Collapsible title="Step components" meta={`${Object.keys(ring.rules ?? {}).length} gates with rules`}>
                <Select label="Gate" value={String(gateIx)} options={Array.from({ length: gateCount(ring) }, (_, i) => opt(String(i), `Gate ${i + 1}${ring.rules?.[i] ? ' •' : ''}`))} onChange={(v) => setGateIx(Number(v))} />
                <ControlGrid columns={2}>
                  <Param label="Chance" value={rule.chance ?? 1} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setRule({ chance: v })} />
                  <Param label="Ratchet" value={rule.ratchet ?? 1} min={1} max={4} step={1} format={(v) => `${v}×`} onChange={(v) => setRule({ ratchet: v })} />
                  <Param label="Every Nth lap" value={rule.every?.n ?? 1} min={1} max={16} step={1} onChange={(v) => setRule({ every: { n: v, offset: rule.every?.offset ?? 0 } })} />
                </ControlGrid>
                <Toggle label="Pulse" description="Repeats until the next gate" checked={!!rule.pulse} onChange={(v) => setRule({ pulse: v })} />
                <Toggle label="Random note" description="A note from the scale, the same for the same seed" checked={!!rule.random} onChange={(v) => setRule({ random: v })} />
                <Toggle label="First lap only" description="Plays once, then stays quiet" checked={!!rule.firstOnly} onChange={(v) => setRule({ firstOnly: v })} />
                <Select label="Then jump to" value={rule.jump === undefined ? 'none' : String(rule.jump)} options={[opt('none', 'No jump'), ...Array.from({ length: gateCount(ring) }, (_, i) => opt(String(i), `Gate ${i + 1}`))]} onChange={(v) => setRule({ jump: v === 'none' ? undefined : Number(v) })} />
                <Select label="Parameter lock" value={lockId || 'none'} options={[opt('none', lockParams.length ? 'No lock' : 'Play once to list the params'), ...lockParams.map((q) => opt(q.id, `${q.group}: ${q.label}`))]}
                  onChange={(v) => { const q = lockParams.find((x) => x.id === v); setRule({ locks: v === 'none' || !q ? undefined : { [v]: q.default } }); }} />
                {lockSpec && <Param label={`Lock: ${lockSpec.label}`} value={rule.locks![lockId]!} min={lockSpec.min} max={lockSpec.max} step={lockSpec.step} unit={lockSpec.unit ? ` ${lockSpec.unit}` : ''} onChange={(v) => setRule({ locks: { [lockId]: v } })} />}
                <PillButton size="sm" onClick={() => setRule(null)}>Clear this gate's rules</PillButton>
              </Collapsible>
            </PaneGroup>
          )}

          <PaneGroup title="Song">
            <Toggle label="Play as a song" description="Chain presets: each plays for its bars, then the next" checked={!!state.chain?.length}
              onChange={(v) => change((s) => ({ ...s, chain: v ? [{ preset, bars: 8 }] : undefined }))} />
            {state.chain?.map((c, i) => (
              <div className="kepek-row" key={i}>
                <Select label={`Section ${i + 1}`} value={c.preset ?? PRESETS[0]!.name} options={PRESETS.filter((x) => !x.state.chain).map((x) => opt(x.name))} onChange={(v) => change((s) => ({ ...s, chain: s.chain!.map((x, j) => (j === i ? { ...x, preset: v } : x)) }))} />
                <NumberField label="Bars" value={c.bars} min={1} max={512} onChange={(v) => change((s) => ({ ...s, chain: s.chain!.map((x, j) => (j === i ? { ...x, bars: v } : x)) }))} />
                <PillButton size="sm" onClick={() => change((s) => ({ ...s, chain: s.chain!.filter((_, j) => j !== i) }))}>Remove</PillButton>
              </div>
            ))}
            {state.chain?.length ? <PillButton size="sm" onClick={() => change((s) => ({ ...s, chain: [...s.chain!, { preset: PRESETS[1]!.name, bars: 8 }] }))}>Add a section</PillButton> : null}
            {state.chain?.length ? <p className="kepek-note">A song restarts the well: press Play again (or pick it as a preset) to hear it from the top.</p> : null}
          </PaneGroup>
        </div>
      </div>

      <CaptureBar cap={cap} />
      <SectionHeading title="How it works" meta="gravity time, locked time, the centre" />
      <p className="kepek-note">A coin spins faster as it falls (Kepler's law, turned by the Kepler knob), so evenly spaced gates give an accelerando, then a roll; the rate cap stops the flood near the centre. Locked time snaps every gate onto the ring's grid (5:4, 7/8, 11/16, …), and the readout shows the meters in play and when they line up again. Notes are scheduled ahead on the audio clock; the drawing never decides when a note plays.</p>
    </div>
  );
}

const presetBy = (name: string) => PRESETS.find((x) => x.name === name);
