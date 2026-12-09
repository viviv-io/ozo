// LFOs and the mod wheel on the Instruments player. Each LFO moves one of the engine's knobs; the wheel (MIDI CC 1)
// lifts one. Sync is offered only while music is playing and its tempo is known, and then the LFO locks to that beat.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PaneGroup, Param, PillButton, Select, Toggle } from 'maia-ui';
import { toast } from '../../src/api';
import { arm, knobs } from '../controls/learn';
import { asBinding, deviceShort } from '../controls/knob';
import type { Playable } from './types';
import { DIVISIONS, ModRunner, SHAPE_LABEL, SHAPES, modKey, readMod, type LfoSlot, type ModState, type Shape } from './modulate';
import { musicFrom, type Music } from './music';

const OFF = [{ value: '', label: 'Off' }];
const shapes = SHAPES.map((s) => ({ value: s, label: SHAPE_LABEL[s] }));
const divs = DIVISIONS.map((d) => ({ value: d.id, label: d.label }));

function save(id: string, state: ModState): void {
  try { localStorage.setItem(modKey(id), JSON.stringify(state)); } catch { /* private window */ }
}

/** The station's sound and tempo, every couple of seconds. A miss means nothing is playing. */
function useMusic(): Music {
  const [m, set] = useState<Music>({ playing: false, bpm: null });
  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const [s, b] = await Promise.all([
          fetch('/api/broadcast/status').then((r) => r.json()),
          fetch('/api/broadcast/blend').then((r) => r.json()),
        ]);
        if (live) set(musicFrom(s, b));
      } catch { if (live) set({ playing: false, bpm: null }); }
    };
    void read();
    const t = setInterval(() => void read(), 2000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return m;
}

export function ModPanel({ engine, engineId, rev, modRef }: {
  engine: Playable; engineId: string; rev: number; modRef: { current: ModRunner | null };
}) {
  const runner = useRef<ModRunner | null>(null);
  if (!runner.current) runner.current = new ModRunner(readMod(typeof localStorage === 'undefined' ? null : localStorage.getItem(modKey(engineId))));
  const mod = runner.current;
  modRef.current = mod;
  const [state, setState] = useState(mod.state);
  const [wheel, setWheel] = useState(0);
  const music = useMusic();
  const bpm = useRef<number | null>(null);
  bpm.current = music.playing ? music.bpm : null;

  const put = (next: ModState) => { mod.state = next; setState(next); save(engineId, next); };
  // A preset lands in this render, before the next frame, so the LFOs swing around the new knobs.
  const seenRev = useRef(rev);
  if (seenRev.current !== rev) {
    seenRev.current = rev;
    mod.capture((id) => engine.getParam(id), engine.params.map((p) => p.id));
  }

  useEffect(() => {
    mod.capture((id) => engine.getParam(id), engine.params.map((p) => p.id));
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      mod.step(dt, bpm.current, engine.params, (id, v) => engine.setParam(id, v));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    const meter = setInterval(() => setWheel(mod.wheelValue), 100);
    return () => { cancelAnimationFrame(frame); clearInterval(meter); };
  }, [engine, mod]);

  const targets = engine.params.filter((p) => !p.options);
  const options = [...OFF, ...targets.map((p) => ({ value: p.id, label: `${p.group} · ${p.label}` }))];
  const setLfo = (i: number, patch: Partial<LfoSlot>) => {
    const lfos = state.lfos.map((s, n) => (n === i ? { ...s, ...patch } : s));
    put({ ...state, lfos });
  };

  return (
    <PaneGroup title="Modulation">
      <div className="ins-mod">
        <KnobAssign engineId={engineId} targets={targets.map((p) => ({ id: p.id, label: `${p.group} · ${p.label}` }))} />
        <p className="ins-dim ins-small">
          {music.playing && music.bpm ? `Music is playing at ${Math.round(music.bpm)} BPM. Sync locks an LFO to it.`
            : music.playing ? 'Music is playing. Sync appears once its tempo is known.'
              : 'Sync appears while music is playing.'}
        </p>
        <div className="ins-lfo">
          <Select label="Mod wheel" layout="stack" value={state.wheel.dest ?? ''} options={options}
            onChange={(dest) => put({ ...state, wheel: { ...state.wheel, dest: dest || null } })} />
          <Param variant="slider" label="Wheel amount" min={0} max={1} step={0.01} value={state.wheel.amount} defaultValue={0.5}
            format={(v) => `${Math.round(v * 100)}%`} onChange={(amount) => put({ ...state, wheel: { ...state.wheel, amount } })} />
          <span className="ins-wheel" aria-hidden><i style={{ width: `${Math.round(wheel * 100)}%` }} /></span>
        </div>
        {state.lfos.map((slot, i) => (
          <LfoRow key={i} n={i + 1} slot={slot} options={options} music={music.playing && music.bpm != null} onChange={(p) => setLfo(i, p)} />
        ))}
      </div>
    </PaneGroup>
  );
}

function KnobAssign({ engineId, targets }: { engineId: string; targets: { id: string; label: string }[] }) {
  const prefs = useSyncExternalStore(knobs.prefs.subscribe, knobs.prefs.get);
  const [dest, setDest] = useState(targets[0]?.id ?? '');
  const [arming, setArming] = useState(false);
  const prefix = `${engineId}:`;
  const rows = Object.entries(prefs.cc).filter(([k]) => k.startsWith(prefix));
  const assign = async () => {
    const spec = targets.find((t) => t.id === dest);
    if (!spec) { toast('Pick a control for the knob'); return; }
    setArming(true);
    const key = `${engineId}:${spec.id}`;
    knobs.onLearn = (_k, n) => {
      setArming(false);
      const b = knobs.prefs.bindingFor(key);
      const who = b?.device ? deviceShort(b.device) : 'controller';
      toast(`${spec.label} follows ${who} CC ${n}${b?.mode === 'rel' ? ', one step per click' : ''}`);
    };
    const ok = await arm(key);
    if (!ok) { setArming(false); toast('This browser has no MIDI access', 'warn'); return; }
    toast(`Turn a knob on the MiniLab or MicroFreak for ${spec.label}`);
  };
  return (
    <div className="ins-lfo">
      <p className="ins-dim ins-small">
        {arming ? 'Turn a knob now. The MiniLab has to be on a User program (Arturia mode keeps the knobs to itself). The MicroFreak sends its knobs when Utility, MIDI, knob send CCs is on.'
          : 'Pick a control, press Assign, then turn a knob on the MiniLab or the MicroFreak. A pot sets it. An endless encoder steps it. Right-click a knob does the same.'}
      </p>
      <Select label="Knob moves" layout="stack" value={dest} options={targets.map((t) => ({ value: t.id, label: t.label }))}
        onChange={setDest} />
      <div className="ins-row">
        <PillButton size="sm" pressed={arming} onClick={() => void assign()}>{arming ? 'Listening' : 'Assign'}</PillButton>
      </div>
      {rows.map(([key, raw]) => {
        const id = key.slice(prefix.length);
        const b = asBinding(raw);
        const name = targets.find((t) => t.id === id)?.label ?? id;
        return (
          <div className="ins-row" key={key}>
            <span className="ins-small">{deviceShort(b.device)} CC {b.cc} → {name}{b.mode === 'rel' ? ' · steps' : ''}</span>
            <PillButton size="sm" onClick={() => knobs.prefs.forget(key)}>Forget</PillButton>
          </div>
        );
      })}
    </div>
  );
}

function LfoRow({ n, slot, options, music, onChange }: {
  n: number; slot: LfoSlot; options: { value: string; label: string }[]; music: boolean; onChange: (p: Partial<LfoSlot>) => void;
}) {
  return (
    <div className="ins-lfo">
      <div className="ins-row">
        <Toggle label={`LFO ${n}`} checked={slot.on} onChange={(on) => onChange({ on })} />
        {music && <PillButton size="sm" pressed={slot.sync} onClick={() => onChange({ sync: !slot.sync })}>Sync</PillButton>}
      </div>
      <Select label="Shape" layout="stack" value={slot.shape} options={shapes} onChange={(shape) => onChange({ shape: shape as Shape })} />
      <Select label="Moves" layout="stack" value={slot.dest ?? ''} options={options} onChange={(dest) => onChange({ dest: dest || null })} />
      {slot.sync && music
        ? <Select label="Length" layout="stack" value={slot.division} options={divs} onChange={(division) => onChange({ division })} />
        : <Param variant="slider" label="Rate" min={0.05} max={12} step={0.01} value={slot.rate} defaultValue={0.5} format={(v) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} Hz`} onChange={(rate) => onChange({ rate })} />}
      <Param variant="slider" label="Amount" min={0} max={1} step={0.01} value={slot.amount} defaultValue={0.25}
        format={(v) => `${Math.round(v * 100)}%`} onChange={(amount) => onChange({ amount })} />
    </div>
  );
}
