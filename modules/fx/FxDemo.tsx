// The bare demo for the shared modules: 3-Osc played by tikit (the arp, modules/sequencer), through kerek (the FX
// rack, an insert before the engine's limiter) and then nobon's stage (the macro tool: big macros, hold pads,
// transitions and the stream commands). Controls are maia-ui's. Audio starts on the first click or key.
import { CaptureMount } from '../capture/Mount';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ControlGrid, HoldPad, ModMeter, PadGrid, PaneGroup, Param, PillButton, PrimaryButton, Segmented, Select, Toggle } from 'maia-ui';
import { pitchName } from 'theory';
import { Piano } from '../keys/Piano';
import { qwertyNote } from '../keys/qwerty';
import { ARP_MODES, type ArpMode, RATES, type Rate, type Sequencer, createSequencer, engineTarget } from '../sequencer/index';
import { formatValue } from '../synths/SynthDemo';
import { type ParamSpec, fromUnit, toUnit } from '../synths/engine/types';
import { ThreeOscSynth } from '../synths/three-osc/engine';
import { EFFECTS, FAMILIES, effectByType } from './effects/index';
import { type NobonMod, PERFORMANCE_MACROS, STAGE_TRANSITIONS, stageMacros } from './macro';
import { NobonLfos } from './NobonLfos';
import { type RackNode, createRackNode } from './node';
import type { RackState, SlotState } from './rack';
import '../keys/keys.css';
import '../synths/synths.css';
import './fx.css';

const NONE = new Set<number>();

/** Starting chain: a few effects most patches want, so the page sounds like something at once. */
const START: RackState = {
  version: 1,
  slots: [
    { id: 's1', type: 'chorus', on: true, mix: 0.5, params: { mode: 1 } },
    { id: 's2', type: 'delay', on: true, mix: 0.25, params: { sync: 6, feedback: 0.45, pingpong: 1, damp: 0.4 } },
    { id: 's3', type: 'reverb', on: true, mix: 0.3, params: { decay: 3.5, predelay: 25 } },
    { id: 's4', type: 'limiter', on: true, mix: 1, params: {} },
  ],
};

export function Control({ spec, value, onChange }: { spec: ParamSpec; value: number; onChange: (v: number) => void }) {
  if (spec.options) {
    return <Select label={spec.label} layout="stack" value={String(value)} options={spec.options.map((label, i) => ({ value: String(i), label }))} onChange={(v) => onChange(Number(v))} />;
  }
  if (spec.curve === 'log') {
    return <Param label={spec.label} min={0} max={1} step={0.001} value={toUnit(spec, value)} defaultValue={toUnit(spec, spec.default)}
      format={(u) => formatValue(spec, fromUnit(spec, u))} onChange={(u) => onChange(fromUnit(spec, u))} />;
  }
  return <Param label={spec.label} min={spec.min} max={spec.max} step={spec.step} value={value} defaultValue={spec.default} format={(v) => formatValue(spec, v)} onChange={onChange} />;
}

interface Audio { engine: ThreeOscSynth; seq: Sequencer; rack: RackNode; stage: RackNode; ctx: AudioContext }

export function FxDemo() {
  const audio = useRef<Audio | null>(null);
  const [started, setStarted] = useState(false);
  const [rack, setRack] = useState<RackState>(START);
  const [open, setOpen] = useState('s3');
  const [add, setAdd] = useState('');
  // tikit
  const [arpOn, setArpOn] = useState(true);
  const [mode, setMode] = useState<ArpMode>('up');
  const [octaves, setOctaves] = useState(2);
  const [rate, setRate] = useState<Rate>('1/16');
  const [gate, setGate] = useState(60);
  const [swing, setSwing] = useState(54);
  const [latch, setLatch] = useState(true);
  const [ratchet, setRatchet] = useState(1);
  const [bpm, setBpm] = useState(122);
  const [held, setHeld] = useState<ReadonlySet<number>>(new Set());
  const [low, setLow] = useState(48);
  // nobon
  const [macros, setMacros] = useState<Record<string, number>>({});
  const [knobs, setKnobs] = useState<Record<string, number>>({});
  const [mods, setMods] = useState<Record<string, NobonMod>>({});
  const [log, setLog] = useState<string[]>([]);

  const ensure = useCallback((): Audio => {
    if (audio.current) { void audio.current.ctx.resume(); return audio.current; }
    const engine = new ThreeOscSynth();
    engine.loadPreset('Rubber Pluck');
    const ctx = engine.start();
    const rackNode = createRackNode(ctx, { rack: START });
    const stage = createRackNode(ctx);
    stage.useStage();
    rackNode.output.connect(stage.input);
    engine.setInsert({ input: rackNode.input, output: stage.output });
    const seq = createSequencer({ target: engineTarget(engine), now: () => ctx.currentTime, bpm });
    stage.on((m) => {
      if (m.t === 'values') { setMacros(m.values); setMods(m.mods ?? {}); }
      else if (m.t === 'launched') setLog((l) => [`${m.transition}: beats ${m.start.toFixed(0)} to ${m.end.toFixed(0)}`, ...l].slice(0, 6));
      else setLog((l) => [`error: ${m.message}`, ...l].slice(0, 6));
    });
    audio.current = { engine, seq, rack: rackNode, stage, ctx };
    // For checks from the console or a test driver: the live graph (this is a bare demo page).
    (globalThis as { __fxDemo?: Audio }).__fxDemo = audio.current;
    setStarted(true);
    return audio.current;
  }, [bpm]);

  // Keep the FX clocks (synced delays, nobon's bars) on the sequencer's beat.
  const syncClock = useCallback((a: Audio) => {
    const t = a.ctx.currentTime;
    a.rack.clock(bpm, a.seq.clock.beatAt(t), t);
    a.stage.clock(bpm, a.seq.clock.beatAt(t), t);
  }, [bpm]);

  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    a.seq.arp.set({ on: arpOn, mode, octaves, rate, gate, swing, latch, ratchet });
    if (!arpOn) a.seq.arp.clear();
  }, [arpOn, mode, octaves, rate, gate, swing, latch, ratchet, started]);
  useEffect(() => { const a = audio.current; if (a) { a.seq.setTempo(bpm); syncClock(a); } }, [bpm, syncClock]);
  useEffect(() => () => { const a = audio.current; if (a) { a.seq.stop(); a.seq.panic(); a.engine.allOff(); a.rack.dispose(); a.stage.dispose(); } }, []);

  const down = useCallback((note: number) => {
    const a = ensure();
    setHeld((h) => new Set(h).add(note));
    if (!arpOn) { a.engine.noteOn(note, 0.8); return; }
    a.seq.arp.press(note, 0.8);
    if (!a.seq.running) { a.seq.start(); syncClock(a); }
  }, [ensure, arpOn, syncClock]);
  const up = useCallback((note: number) => {
    const a = audio.current;
    setHeld((h) => { const s = new Set(h); s.delete(note); return s; });
    if (!a) return;
    if (!arpOn) a.engine.noteOff(note); else a.seq.arp.release(note);
  }, [arpOn]);

  useEffect(() => {
    const typing = (e: KeyboardEvent) => e.target instanceof Element && !!e.target.closest('input, select, textarea');
    const kd = (e: KeyboardEvent) => { if (e.repeat || e.metaKey || e.ctrlKey || typing(e)) return; const n = qwertyNote(e.key, 4); if (n !== null) { e.preventDefault(); down(n); } };
    const ku = (e: KeyboardEvent) => { const n = qwertyNote(e.key, 4); if (n !== null) up(n); };
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  }, [down, up]);

  // kerek edits: change the mirror here and send the one change to the audio thread.
  const edit = (fn: (s: SlotState[]) => SlotState[], send?: (r: RackNode) => void) => {
    setRack((r) => {
      const next = { ...r, slots: fn(r.slots.map((s) => ({ ...s, params: { ...s.params } }))) };
      const a = audio.current;
      if (a) { if (send) send(a.rack); else a.rack.load(next); }
      return next;
    });
  };
  const nextId = () => `s${Math.max(0, ...rack.slots.map((s) => Number(s.id.slice(1)) || 0)) + 1}`;
  const move = (i: number, d: number) => edit((s) => { const j = i + d; if (j < 0 || j >= s.length) return s; [s[i], s[j]] = [s[j]!, s[i]!]; return s; });

  const options = useMemo(() => FAMILIES.flatMap((f) => f.types.map((t) => ({ value: t, label: `${f.label}: ${effectByType(t)!.name}` }))), []);
  const stageDefs = useMemo(() => new Map(stageMacros().map((m) => [m.id, m])), []);
  const openSlot = rack.slots.find((s) => s.id === open);
  const openDef = openSlot && effectByType(openSlot.type);

  return (
    <div className="syn fxd">
      <header className="syn-top">
        <div>
          <h1>tikit, kerek and nobon</h1>
          <p className="syn-line">3-Osc played by tikit (the arp), through kerek (the FX rack) and nobon (one-knob transitions). Hold keys on the piano or your computer keyboard; latch keeps the arp going.</p>
        </div>
        <div className="syn-bar">
          {!started && <PrimaryButton onClick={() => ensure()}>Start sound</PrimaryButton>}
          <div className="syn-vol"><Param variant="slider" label="Tempo" min={60} max={180} step={1} value={bpm} defaultValue={122} format={(v) => `${v} BPM`} onChange={setBpm} /></div>
          <PillButton onClick={() => { const a = audio.current; if (a) { a.seq.stop(); a.seq.arp.clear(); a.seq.panic(); a.stage.resetMacros(); } setHeld(new Set()); }}>Stop all</PillButton>
        </div>
      </header>

      <PaneGroup title="tikit: arp">
        <div className="fxd-row">
          <Toggle label="Arp" checked={arpOn} onChange={setArpOn} />
          <Toggle label="Latch" checked={latch} onChange={setLatch} />
          <Select label="Mode" value={mode} options={ARP_MODES.map((m) => ({ value: m, label: m }))} onChange={(v) => setMode(v as ArpMode)} />
          <Select label="Rate" value={rate} options={RATES.map((r) => ({ value: r, label: r.replace('d', ' dotted').replace('t', ' triplet') }))} onChange={(v) => setRate(v as Rate)} />
          <span className="fxd-label">Octaves</span>
          <Segmented label="Octaves" value={String(octaves)} options={['1', '2', '3', '4'].map((v) => ({ value: v, label: v }))} onChange={(v) => setOctaves(Number(v))} />
          <span className="fxd-label">Ratchet</span>
          <Segmented label="Ratchet" value={String(ratchet)} options={['1', '2', '3', '4'].map((v) => ({ value: v, label: `${v}x` }))} onChange={(v) => setRatchet(Number(v))} />
        </div>
        <ControlGrid columns={3} toggle={false}>
          <Param label="Gate" min={5} max={150} step={1} value={gate} defaultValue={60} unit="%" onChange={setGate} />
          <Param label="Swing" min={50} max={75} step={1} value={swing} defaultValue={50} unit="%" onChange={setSwing} />
        </ControlGrid>
      </PaneGroup>

      <div className="fxd-cols">
        <PaneGroup title="kerek: FX chain">
          <ol className="fxd-chain">
            {rack.slots.map((s, i) => {
              const def = effectByType(s.type)!;
              return (
                <li key={s.id} className={`fxd-slot${s.id === open ? ' is-open' : ''}${s.on ? '' : ' is-off'}`}>
                  <button type="button" className="fxd-name" onClick={() => setOpen(s.id)} aria-label={`Edit ${def.name}`}>{i + 1}. {def.name}</button>
                  <Toggle label="On" checked={s.on} onChange={(on) => edit((x) => x.map((y) => (y.id === s.id ? { ...y, on } : y)), (r) => r.setOn(s.id, on))} />
                  <div className="fxd-mix"><Param variant="slider" label="Mix" min={0} max={1} step={0.01} value={s.mix} defaultValue={1} format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(mix) => edit((x) => x.map((y) => (y.id === s.id ? { ...y, mix } : y)), (r) => r.setMix(s.id, mix))} /></div>
                  <PillButton size="sm" aria-label={`Move ${def.name} up`} onClick={() => move(i, -1)}>Up</PillButton>
                  <PillButton size="sm" aria-label={`Move ${def.name} down`} onClick={() => move(i, 1)}>Down</PillButton>
                  <PillButton size="sm" danger aria-label={`Remove ${def.name}`} onClick={() => edit((x) => x.filter((y) => y.id !== s.id))}>Remove</PillButton>
                </li>
              );
            })}
          </ol>
          <div className="fxd-row">
            <Select label="Add effect" value={add} options={[{ value: '', label: 'Choose…' }, ...options]} onChange={setAdd} />
            <PillButton disabled={!add} onClick={() => { const id = nextId(); edit((s) => [...s, { id, type: add, on: true, mix: 1, params: {} }]); setOpen(id); setAdd(''); }}>Add</PillButton>
            <PillButton onClick={() => void navigator.clipboard?.writeText(JSON.stringify(rack, null, 2))}>Copy rack JSON</PillButton>
          </div>
          <p className="syn-dim">{EFFECTS.length} effects. A rack saves as JSON with only the values that differ from the defaults, one per engine preset.</p>
        </PaneGroup>

        {openSlot && openDef && (
          <PaneGroup title={openDef.name}>
            <p className="syn-dim">{openDef.line}</p>
            <ControlGrid columns={3} toggle={false}>
              {openDef.params.map((p) => (
                <Control key={p.id} spec={p} value={openSlot.params[p.id] ?? p.default}
                  onChange={(v) => edit((x) => x.map((y) => (y.id === openSlot.id ? { ...y, params: { ...y.params, [p.id]: v } } : y)), (r) => r.setParam(openSlot.id, p.id, v))} />
              ))}
            </ControlGrid>
          </PaneGroup>
        )}
      </div>

      <PaneGroup title="nobon: macros and transitions">
        <ControlGrid columns={4} toggle={false}>
          {PERFORMANCE_MACROS.map((id) => (
            <div key={id} className="nobon-knob">
              <Param label={stageDefs.get(id)!.label} min={0} max={1} step={0.01} value={knobs[id] ?? 0} defaultValue={0}
                format={() => `${Math.round((macros[id] ?? knobs[id] ?? 0) * 100)}%`}
                onChange={(v) => { setKnobs((k) => ({ ...k, [id]: v })); ensure().stage.macro(id, v); }} />
              <ModMeter label={stageDefs.get(id)!.label} base={knobs[id] ?? 0} value={macros[id] ?? knobs[id] ?? 0} on={!!mods[id]?.lfos}
                span={mods[id]?.span} caption={mods[id]?.lfos ? `${mods[id]!.lfos} LFO${mods[id]!.lfos === 1 ? '' : 's'}` : undefined} />
            </div>
          ))}
        </ControlGrid>
        <PadGrid label="Hold pads" columns={4}>
          {PERFORMANCE_MACROS.map((id, i) => (
            <HoldPad key={id} label={stageDefs.get(id)!.label} hint="Hold" hotkey={'1234'[i]} onHold={(h) => { const s = ensure().stage; if (h) s.hold(id); else s.release(id); }} />
          ))}
        </PadGrid>
        <div className="fxd-row">
          {STAGE_TRANSITIONS.map((t) => (
            <PillButton key={t.id} title={t.line} onClick={() => { const a = ensure(); syncClock(a); a.stage.launch(t.id, { quantize: 1 }); }}>{t.name} ({t.bars} bar{t.bars === 1 ? '' : 's'})</PillButton>
          ))}
        </div>
        <div className="fxd-row">
          {(['build', 'drop', 'breakdown', 'rewind'] as const).map((c) => (
            <PillButton key={c} onClick={() => { const a = ensure(); syncClock(a); a.stage.command(c); }}>!{c}</PillButton>
          ))}
          <PillButton onClick={() => audio.current?.stage.resetMacros()}>Reset macros</PillButton>
        </div>
        <NobonLfos stage={() => ensure().stage} rack={() => audio.current?.rack ?? null}
          rackSlots={rack.slots.map((s, i) => ({ id: s.id, label: `${i + 1}. ${effectByType(s.type)?.name ?? s.type}` }))}
          macros={PERFORMANCE_MACROS.map((id) => ({ id, label: stageDefs.get(id)!.label }))} mods={mods} />
        {log.length > 0 && <ul className="fxd-log">{log.map((l, i) => <li key={i}>{l}</li>)}</ul>}
      </PaneGroup>

      <Piano low={low} high={low + 36} held={held} scale={NONE} tonic={null} focus={NONE} onDown={(n) => down(n)} onUp={up} />
      <div className="syn-pianobar">
        <PillButton size="sm" onClick={() => setLow((l) => Math.max(24, l - 12))}>Octave down</PillButton>
        <span className="syn-dim">{pitchName(low)} to {pitchName(low + 36)}</span>
        <PillButton size="sm" onClick={() => setLow((l) => Math.min(72, l + 12))}>Octave up</PillButton>
      </div>
      <CaptureMount tool="fx" name="kerek and nobon" nodes={() => audio.current?.engine.analyser} describe={() => ({ source: { id: 'fx', name: 'kerek' }, preset: 'Rubber Pluck through the rack', tempo: bpm })} />
    </div>
  );
}
