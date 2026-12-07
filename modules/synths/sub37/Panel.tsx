// wubuw's demo page, laid out like a hardware panel: sections left to right (Modulation, Oscillators, Mixer, Filter,
// Envelopes, Keyboard, Arp, Output), each a row of maia-ui controls. Below: the wheels, the Holo output scope (wave and
// spectrum, slow under Reduce Motion), and the Keys module's piano with computer keys and MIDI in. MIDI CCs follow a common mono-synth map, so a
// hardware controller's knobs move the matching controls here.
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ControlGrid, Fader, PaneGroup, Param, PillButton, Segmented, Select } from 'maia-ui';
import { type MidiEvent, MidiKeys, pitchName, velocityLevel } from 'theory';
import { Scope } from '../../instruments/Scope';
import { Piano } from '../../keys/Piano';
import { qwertyNote } from '../../keys/qwerty';
import { CaptureBar } from '../../capture/CaptureBar';
import { changedParams } from '../../capture/describe';
import { useCapture } from '../../capture/useCapture';
import { MidiChip } from '../../keys/MidiChip';
import { useMidiChoice } from '../../instruments/useMidiChoice';
import { ARP_MODES, type ArpMode, type Sequencer, createSequencer, engineTarget } from '../../sequencer';
import { formatValue } from '../SynthDemo';
import { type ParamSpec, fromUnit, toUnit } from '../engine/types';
import type { Sub37Synth } from './engine';
import '../../keys/keys.css';
import '../synths.css';
import './sub37.css';

const NONE = new Set<number>();

/** Panel sections, in order, and the param groups inside each. */
const SECTIONS: readonly { title: string; groups: readonly string[] }[] = [
  { title: 'Modulation', groups: ['LFO 1', 'LFO 2', 'Mod 1', 'Mod 2', 'Mod 3', 'Mod 4'] },
  { title: 'Oscillators', groups: ['Osc 1', 'Osc 2'] },
  { title: 'Mixer', groups: ['Mixer'] },
  { title: 'Filter', groups: ['Filter'] },
  { title: 'Envelopes', groups: ['Filter env', 'Amp env'] },
  { title: 'Keyboard', groups: ['Keyboard'] },
];

/** CC number to param id: a common mono-synth layout (wheel, LFO rates, glide, filter, envelopes). */
export const CC_MAP: Readonly<Record<number, string>> = {
  1: 'mod.wheel', 3: 'lfo1.rate', 5: 'glide.time', 8: 'lfo2.rate', 9: 'osc1.wave', 14: 'osc2.wave', 13: 'osc2.fine',
  18: 'filter.drive', 19: 'filter.cutoff', 21: 'filter.res', 22: 'filter.kb', 27: 'filter.env',
  23: 'fenv.attack', 24: 'fenv.decay', 25: 'fenv.sustain', 26: 'fenv.release',
  28: 'aenv.attack', 29: 'aenv.decay', 30: 'aenv.sustain', 31: 'aenv.release',
};

const ARP_RATES = ['1/4', '1/8', '1/8t', '1/16', '1/16t', '1/32'] as const;

function Control({ spec, value, onChange }: { spec: ParamSpec; value: number; onChange: (v: number) => void }) {
  if (spec.options) {
    const options = spec.options.map((label, i) => ({ value: String(i), label }));
    if (spec.options.length <= 3) return <Segmented label={spec.label} value={String(value)} options={options} onChange={(v) => onChange(Number(v))} />;
    return <Select label={spec.label} layout="stack" value={String(value)} options={options} onChange={(v) => onChange(Number(v))} />;
  }
  if (spec.curve === 'log') {
    return <Param label={spec.label} min={0} max={1} step={0.001} value={toUnit(spec, value)} defaultValue={toUnit(spec, spec.default)}
      format={(u) => formatValue(spec, fromUnit(spec, u))} onChange={(u) => onChange(fromUnit(spec, u))} />;
  }
  return <Param label={spec.label} min={spec.min} max={spec.max} step={spec.step} value={value} defaultValue={spec.default}
    format={(v) => formatValue(spec, v)} onChange={onChange} />;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="w37-section" aria-label={title}>
      <h2 className="w37-title">{title}</h2>
      <div className="w37-row">{children}</div>
    </section>
  );
}

export function Panel({ engine }: { engine: Sub37Synth }) {
  const read = () => Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)]));
  const [values, setValues] = useState<Record<string, number>>(read);
  const [preset, setPreset] = useState(engine.presets[0]?.name ?? '');
  const [volume, setVolume] = useState(0.7);
  const [bend, setBend] = useState(0);
  const [held, setHeld] = useState<ReadonlySet<number>>(new Set());
  const [low, setLow] = useState(24);
  const [baseOctave, setBaseOctave] = useState(2);
  const [running, setRunning] = useState(false);
  const [arp, setArp] = useState({ on: false, mode: 'up' as ArpMode, rate: '1/16' as (typeof ARP_RATES)[number], octaves: 1, latch: false });
  const midiKeys = useRef(new MidiKeys());
  const seq = useRef<Sequencer | null>(null);

  const set = useCallback((id: string, v: number) => { engine.setParam(id, v); setValues((s) => ({ ...s, [id]: engine.getParam(id) })); }, [engine]);
  const load = (name: string) => { engine.loadPreset(name); setPreset(name); setValues(read()); };

  const sequencer = useCallback(() => {
    if (!seq.current) {
      const ctx = engine.start();
      seq.current = createSequencer({ target: engineTarget(engine), now: () => ctx.currentTime, bpm: engine.getParam('lfo.bpm') });
    }
    return seq.current;
  }, [engine]);

  // The arp (tikit, the shared sequencer) takes the keys while it is on.
  useEffect(() => {
    if (!arp.on) { if (seq.current?.running) { seq.current.stop(); seq.current.arp.clear(); } return; }
    const s = sequencer();
    s.arp.set({ mode: arp.mode, rate: arp.rate, octaves: arp.octaves, latch: arp.latch, gate: 70 });
    if (!s.running) s.start();
  }, [arp, sequencer]);
  useEffect(() => { seq.current?.setTempo(values['lfo.bpm']!); }, [values]);

  const down = useCallback((note: number, vel = 0.8) => {
    if (arp.on) sequencer().arp.press(note, vel); else engine.noteOn(note, vel);
    setRunning(true);
    setHeld((h) => new Set(h).add(note));
  }, [engine, arp.on, sequencer]);
  const up = useCallback((note: number) => {
    if (arp.on) seq.current?.arp.release(note); else engine.noteOff(note);
    setHeld((h) => { const s = new Set(h); s.delete(note); return s; });
  }, [engine, arp.on]);

  // Capture: wubuw's output after its limiter, and what was played (keys and screen as notes, MIDI raw).
  const cap = useCapture({ tool: 'demo:sub37', sources: [engine], describe: () => ({ source: { id: engine.id, name: 'wubuw' }, preset, changed: changedParams(engine, preset) }) });
  const keyDown = useCallback((n: number) => { cap.note(true, n, 0.8); down(n); }, [cap.note, down]);
  const keyUp = useCallback((n: number) => { cap.note(false, n); up(n); }, [cap.note, up]);

  const midi = useMidiChoice(useCallback((ev: MidiEvent) => {
    const k = midiKeys.current;
    if (ev.kind === 'on') { k.press(ev.note); down(ev.note, velocityLevel(ev.velocity)); }
    else if (ev.kind === 'off') { if (k.lift(ev.note)) up(ev.note); }
    else if (ev.kind === 'sustain') { for (const n of k.setPedal(ev.down)) up(n); }
    else { for (const n of k.sounding()) up(n); k.clear(); }
  }, [down, up]), useCallback((data: Uint8Array) => {
    cap.raw(data);
    const type = data[0]! & 0xf0;
    if (type === 0xe0) { const pos = (((data[2]! << 7) | data[1]!) - 8192) / 8192; engine.bendWheel(pos); setBend(pos); return; }
    if (type !== 0xb0) return;
    const id = CC_MAP[data[1]!];
    const spec = id ? engine.params.find((p) => p.id === id) : undefined;
    if (spec) set(spec.id, fromUnit(spec, data[2]! / 127));
  }, [engine, set, cap.raw]), 'wubuw');

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || (e.target instanceof Element && e.target.closest('input, select, textarea, [role="slider"]'))) return;
      if (e.key === 'z') { setBaseOctave((o) => Math.max(0, o - 1)); return; }
      if (e.key === 'x') { setBaseOctave((o) => Math.min(7, o + 1)); return; }
      const n = qwertyNote(e.key, baseOctave);
      if (n !== null) { e.preventDefault(); keyDown(n); }
    };
    const ku = (e: KeyboardEvent) => { const n = qwertyNote(e.key, baseOctave); if (n !== null) keyUp(n); };
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  }, [baseOctave, keyDown, keyUp]);

  useEffect(() => { engine.setVolume(volume); }, [engine, volume]);
  useEffect(() => () => { seq.current?.panic(); engine.allOff(); }, [engine]);

  const byGroup = useMemo(() => {
    const m = new Map<string, ParamSpec[]>();
    for (const p of engine.params) if (p.group !== 'Output') m.set(p.group, [...(m.get(p.group) ?? []), p]);
    return m;
  }, [engine]);
  const spec = (id: string) => engine.params.find((p) => p.id === id)!;
  const about = engine.presets.find((p) => p.name === preset)?.why;

  return (
    <div className="syn w37">
      <header className="syn-top">
        <div>
          <h1>wubuw</h1>
          <MidiChip scope="wubuw" scopeName="wubuw" />
<p className="syn-line">A fat two-oscillator analogue-style mono synth: two morphing oscillators with hard sync, a sub and noise, a driven
            4-pole ladder with 6 to 24 dB slopes, two looping envelopes, two LFOs and a mod matrix. Mono or duo, with glide.</p>
        </div>
        <div className="syn-bar">
          <Select label="Preset" value={preset} options={engine.presets.map((p) => ({ value: p.name, label: p.name }))} onChange={load} />
          <div className="syn-vol"><Param variant="slider" label="Volume" min={0} max={1} step={0.01} value={volume} defaultValue={0.7}
            format={(v) => `${Math.round(v * 100)}%`} onChange={setVolume} /></div>
        </div>
      </header>
      {about ? <p className="syn-line w37-why">{about}</p> : null}

      <div className="w37-panel">
        {SECTIONS.map((s) => (
          <Section key={s.title} title={s.title}>
            {s.groups.map((g) => (
              <PaneGroup key={g} title={g}>
                <ControlGrid display="dial" toggle={false}>
                  {(byGroup.get(g) ?? []).map((p) => <Control key={p.id} spec={p} value={values[p.id]!} onChange={(v) => set(p.id, v)} />)}
                </ControlGrid>
              </PaneGroup>
            ))}
          </Section>
        ))}
        <Section title="Arp">
          <PaneGroup title="tikit arp">
            <ControlGrid display="dial" toggle={false}>
              <Segmented label="Arp" value={arp.on ? 'on' : 'off'} options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }]}
                onChange={(v) => setArp((a) => ({ ...a, on: v === 'on' }))} />
              <Select label="Mode" layout="stack" value={arp.mode} options={ARP_MODES.map((m) => ({ value: m, label: m }))}
                onChange={(m) => setArp((a) => ({ ...a, mode: m as ArpMode }))} />
              <Select label="Rate" layout="stack" value={arp.rate} options={ARP_RATES.map((r) => ({ value: r, label: r }))}
                onChange={(r) => setArp((a) => ({ ...a, rate: r as (typeof ARP_RATES)[number] }))} />
              <Segmented label="Octaves" value={String(arp.octaves)} options={['1', '2', '3', '4'].map((o) => ({ value: o, label: o }))}
                onChange={(o) => setArp((a) => ({ ...a, octaves: Number(o) }))} />
              <Segmented label="Latch" value={arp.latch ? 'on' : 'off'} options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }]}
                onChange={(v) => setArp((a) => ({ ...a, latch: v === 'on' }))} />
              <Control spec={spec('lfo.bpm')} value={values['lfo.bpm']!} onChange={(v) => set('lfo.bpm', v)} />
            </ControlGrid>
          </PaneGroup>
        </Section>
        <Section title="Output">
          <PaneGroup title="Wheels">
            <div className="w37-wheels">
              <Fader label="Pitch" min={-1} max={1} step={0.01} value={bend} defaultValue={0} display={`${bend > 0 ? '+' : ''}${(bend * values['bend.range']!).toFixed(1)} st`}
                onChange={(v) => { setBend(v); engine.bendWheel(v); }} />
              <Fader label="Mod" min={0} max={1} step={0.01} value={values['mod.wheel']!} defaultValue={0} display={`${Math.round(values['mod.wheel']! * 100)}%`}
                onChange={(v) => set('mod.wheel', v)} />
            </div>
          </PaneGroup>
          <PaneGroup title="Output">
            <ControlGrid display="dial" toggle={false}>
              <Control spec={spec('bend.range')} value={values['bend.range']!} onChange={(v) => set('bend.range', v)} />
              <Control spec={spec('out.level')} value={values['out.level']!} onChange={(v) => set('out.level', v)} />
            </ControlGrid>
          </PaneGroup>
          <PaneGroup title="Scope">
            <Scope sources={() => [engine.analyser]} live={running} label="Output" id="sub37" caption={false} />
          </PaneGroup>
        </Section>
      </div>

      <Piano low={low} high={low + 48} held={held} scale={NONE} tonic={null} focus={NONE} onDown={(n) => keyDown(n)} onUp={keyUp} />
      <div className="syn-pianobar">
        <PillButton size="sm" onClick={() => setLow((l) => Math.max(21, l - 12))} aria-label="Octave down">Octave down</PillButton>
        <span className="syn-dim">{pitchName(low)} to {pitchName(low + 48)}</span>
        <PillButton size="sm" onClick={() => setLow((l) => Math.min(60, l + 12))} aria-label="Octave up">Octave up</PillButton>
        <PillButton size="sm" onClick={() => { seq.current?.panic(); engine.allOff(); midiKeys.current.clear(); setHeld(new Set()); }}>All notes off</PillButton>
        <span className="syn-dim">{running ? '' : 'Click a key or press A to ; to start the sound. '}Keys A to ' play from C{baseOctave}; Z and X change octave.</span>
      </div>
      <CaptureBar cap={cap} />
    </div>
  );
}
