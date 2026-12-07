// The standalone tape page: yoyoy (tape looper) into dilid (time stretcher), fed by 3-Osc played by tikit's arp
// (latched, so there is always something to catch). Hold pads catch, stop the tape, capture and freeze; every other
// control is the effect's own params, grouped. maia-ui controls only. Audio starts on the first click or key.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ControlGrid, HoldPad, PadGrid, PaneGroup, Param, PillButton, PrimaryButton, Select } from 'maia-ui';
import { createSequencer, engineTarget, type Sequencer } from '../sequencer/index';
import { ThreeOscSynth } from '../synths/three-osc/engine';
import { LOOPER, LOOPER_PRESETS } from './effects/looper';
import { STRETCH, STRETCH_PRESETS } from './effects/stretch';
import type { EffectDef, ParamSpec } from './core';
import { Control } from './FxDemo';
import { type TapeNode, TAPE_PORTS, TAPE_RACK, createTapeNode } from './tape';
import '../synths/synths.css';
import './fx.css';

type Values = Record<string, number>;
const defaults = (d: EffectDef): Values => Object.fromEntries(d.params.map((p) => [p.id, p.default]));
/** Params driven by the pads, not shown as controls. */
const PADDED = new Set(['catch', 'stop', 'capture', 'freeze']);
const CHORDS: Record<string, number[]> = { 'A minor': [57, 60, 64, 67], 'F major 7': [53, 57, 60, 64], 'D minor 9': [50, 53, 57, 60, 64] };

interface Audio { engine: ThreeOscSynth; seq: Sequencer; tape: TapeNode; ctx: AudioContext }

function Panel({ def, slot, values, set }: { def: EffectDef; slot: string; values: Values; set: (slot: string, id: string, v: number) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, ParamSpec[]>();
    for (const p of def.params) if (!PADDED.has(p.id)) m.set(p.group, [...(m.get(p.group) ?? []), p]);
    return [...m];
  }, [def]);
  return (
    <div className="syn-groups">
      {groups.map(([g, specs]) => (
        <PaneGroup key={g} title={g}>
          <ControlGrid columns={2} toggle={false}>
            {specs.map((s) => <Control key={s.id} spec={s} value={values[s.id] ?? s.default} onChange={(v) => set(slot, s.id, v)} />)}
          </ControlGrid>
        </PaneGroup>
      ))}
    </div>
  );
}

export function TapeDemo() {
  const audio = useRef<Audio | null>(null);
  const [started, setStarted] = useState(false);
  const [bpm, setBpm] = useState(96);
  const [chord, setChord] = useState('A minor');
  const [loop, setLoop] = useState<Values>(() => defaults(LOOPER));
  const [str, setStr] = useState<Values>(() => defaults(STRETCH));

  const ensure = useCallback((): Audio => {
    if (audio.current) { void audio.current.ctx.resume(); return audio.current; }
    const engine = new ThreeOscSynth();
    engine.loadPreset('Rubber Pluck');
    const ctx = engine.start();
    const tape = createTapeNode(ctx, TAPE_RACK);
    engine.setInsert(tape);
    const seq = createSequencer({ target: engineTarget(engine), now: () => ctx.currentTime, bpm, arp: { mode: 'up-down', octaves: 2, rate: '1/16', latch: true, gate: 55 } });
    audio.current = { engine, seq, tape, ctx };
    (globalThis as { __tapeDemo?: Audio }).__tapeDemo = audio.current;
    setStarted(true);
    return audio.current;
  }, [bpm]);

  const play = useCallback(() => {
    const a = ensure();
    a.seq.arp.clear();
    for (const n of CHORDS[chord]!) a.seq.arp.press(n, 0.8);
    for (const n of CHORDS[chord]!) a.seq.arp.release(n);
    if (!a.seq.running) a.seq.start();
    a.tape.clock(bpm, a.seq.clock.beatAt(a.ctx.currentTime), a.ctx.currentTime);
  }, [ensure, chord, bpm]);

  useEffect(() => { const a = audio.current; if (a) { a.seq.setTempo(bpm); a.tape.clock(bpm); } }, [bpm]);
  useEffect(() => () => { const a = audio.current; if (a) { a.seq.stop(); a.seq.panic(); a.engine.allOff(); a.tape.dispose(); } }, []);

  const set = (slot: string, id: string, v: number) => {
    (slot === 'loop' ? setLoop : setStr)((s) => ({ ...s, [id]: v }));
    audio.current?.tape.setParam(slot, id, v);
  };
  const pad = (slot: string, id: string) => (held: boolean) => { ensure(); set(slot, id, held ? 1 : 0); };
  const preset = (slot: string, list: readonly { name: string; values: Readonly<Values> }[], def: EffectDef) => (name: string) => {
    const p = list.find((x) => x.name === name);
    if (!p) return;
    const next = { ...defaults(def), ...p.values };
    for (const [id, v] of Object.entries(next)) if (!PADDED.has(id)) set(slot, id, v);
  };

  return (
    <div className="syn fxd">
      <header className="syn-top">
        <div>
          <h1>yoyoy and dilid</h1>
          <p className="syn-line">A tape looper into a time stretcher. Start the arp, then hold Catch to keep the last bars as a loop; bend it like tape, or stretch it without changing pitch.</p>
        </div>
        <div className="syn-bar">
          {!started && <PrimaryButton onClick={play}>Start sound</PrimaryButton>}
          <Select label="Chord" value={chord} options={Object.keys(CHORDS).map((c) => ({ value: c, label: c }))} onChange={setChord} />
          <PillButton onClick={play}>Play arp</PillButton>
          <PillButton onClick={() => { const a = audio.current; if (a) { a.seq.stop(); a.seq.arp.clear(); a.seq.panic(); } }}>Stop arp</PillButton>
          <div className="syn-vol"><Param variant="slider" label="Tempo" min={60} max={180} step={1} value={bpm} defaultValue={96} format={(v) => `${v} BPM`} onChange={setBpm} /></div>
        </div>
      </header>

      <PadGrid label="Tape pads" columns={4}>
        <HoldPad label="Catch" hint={`Last ${['1', '2', '4', '8'][loop.bars!]} bars`} hotkey="c" onHold={pad('loop', 'catch')} />
        <HoldPad label="Tape stop" hint="Hold to stop, let go to spin up" hotkey="s" onHold={pad('loop', 'stop')} />
        <HoldPad label="Capture" hint="Stretcher holds the last bars" hotkey="h" onHold={pad('str', 'capture')} />
        <HoldPad label="Freeze" hint="Hold the stretcher still" hotkey="f" onHold={pad('str', 'freeze')} />
      </PadGrid>

      <PaneGroup title="yoyoy: tape looper">
        <div className="fxd-row"><Select label="Preset" value="" options={[{ value: '', label: 'Choose…' }, ...LOOPER_PRESETS.map((p) => ({ value: p.name, label: p.name }))]} onChange={preset('loop', LOOPER_PRESETS, LOOPER)} /></div>
        <Panel def={LOOPER} slot="loop" values={loop} set={set} />
      </PaneGroup>

      <PaneGroup title="dilid: time stretcher">
        <div className="fxd-row"><Select label="Preset" value="" options={[{ value: '', label: 'Choose…' }, ...STRETCH_PRESETS.map((p) => ({ value: p.name, label: p.name }))]} onChange={preset('str', STRETCH_PRESETS, STRETCH)} /></div>
        <Panel def={STRETCH} slot="str" values={str} set={set} />
      </PaneGroup>

      <PaneGroup title="Playground ports">
        <p className="syn-dim">{TAPE_PORTS.map((p) => `${p.label} (${p.dir === 'out' ? 'out' : p.signal})`).join(' · ')}</p>
      </PaneGroup>
    </div>
  );
}
