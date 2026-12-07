// punup's surface, a pop (a DockWindow in ozo's one DockDeck, 'ozo.dock.v1'): the punch-in row (mix on the left, the
// tape lane on the right), nobon's transition beside it (preset, bars, Run, the ride slider), the XY pad that morphs one
// move or two, Back to dry, the quantiser, the bus target, the recorded lane and MIDI learn. maia-ui controls only.
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DOCK_ACCENTS, DockWindow, HoldPad, LevelMeter, PadGrid, PillButton, Segmented, Select, Slider, XYPad, useComfort, useDockDeck } from 'maia-ui';
import { BAR_CHOICES, MESS_TRANSITIONS, MOVES, type MoveDef, type PadAxis, keyLabel, moveById, moveForKey } from './rack';
import { type Grid, punup } from './store';
import './mess.css';

export const DOCK_KEY = 'ozo.dock.v1';
export const PUNUP_ID = 'mess';
/** Open, close or fold punup from anywhere (the header button, the palette, the phone menu). */
export const PUNUP_LINE = 'punup: performance FX on whatever is playing';

const usePunup = () => useSyncExternalStore(punup.subscribe, punup.get, punup.get);

/** Pages whose bare keys play notes: there punup's keys work only while focus is inside the pop. */
const KEYBOARD_PAGES = ['/instruments', '/keys', '/pipip', '/create', '/holo'];

function useMoveKeys(root: React.RefObject<HTMLElement | null>, path: string, on = true) {
  useEffect(() => {
    if (!on) return;
    const typing = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, select, textarea, [contenteditable="true"], [data-keys-own]');
    const inside = () => !!root.current && root.current.contains(document.activeElement);
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (KEYBOARD_PAGES.includes(path) && !inside()) return;
      if (e.code === 'Backspace' && e.shiftKey) { e.preventDefault(); punup.dry(); return; }
      const m = moveForKey(e.code, e.shiftKey);
      if (!m) return;
      e.preventDefault(); punup.press(m.id);
    };
    const up = (e: KeyboardEvent) => {
      // A move lifts on its key, with or without Shift (Shift may have come up first).
      for (const m of MOVES) if (m.code === e.code) punup.release(m.id);
    };
    const blur = () => punup.releaseAll();
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', blur);
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', blur); };
  }, [root, path, on]);
}

function midiHint(id: string, midi: Record<string, { kind: string; ch: number; num: number }>): string | null {
  const b = midi[id];
  return b ? `${b.kind === 'note' ? 'Note' : 'CC'} ${b.num}` : null;
}

/** One pad of the punch-in row. In learn mode a tap arms MIDI learn for it instead of playing it. */
function MovePad({ m, learnMode }: { m: MoveDef; learnMode: boolean }) {
  const s = usePunup();
  const id = `move:${m.id}`;
  const held = s.held.includes(m.id);
  const hint = s.learning === id ? 'Listening…' : midiHint(id, s.midi) ?? keyLabel(m);
  return (
    <div className="punup-pad" data-side={m.side} title={m.line}>
      <HoldPad label={m.label} hint={hint} held={held} learning={s.learning === id}
        onHold={(on) => { if (learnMode) { if (on) punup.learn(id); return; } if (on) punup.press(m.id); else punup.release(m.id); }} />
    </div>
  );
}

const axisValue = (ax: Extract<PadAxis, { slot: string }>, u: number) => ax.from + (ax.to - ax.from) * u;

function XY({ learnMode }: { learnMode: boolean }) {
  const s = usePunup();
  const [a, setA] = useState('repeat');
  const [b, setB] = useState('none');
  const [pt, setPt] = useState({ x: 0.5, y: 0.7 });
  const holding = useRef<string[]>([]);
  const A = moveById(a)!, B = b === 'none' ? null : moveById(b) ?? null;
  const apply = (x: number, y: number) => {
    setPt({ x, y });
    if (!holding.current.length) return;
    if (B) {
      // Two moves: x morphs between them (equal power), y is how far.
      punup.amount(A.id, Math.cos((x * Math.PI) / 2) * y); punup.amount(B.id, Math.sin((x * Math.PI) / 2) * y);
    } else {
      const set = (ax: PadAxis | undefined, u: number) => { if (!ax) return; if ('macro' in ax) punup.macro(ax.macro, u); else punup.param(ax.slot, ax.param, axisValue(ax, u)); };
      set(A.x, x); set(A.y, y);
      if (!A.y) punup.amount(A.id, Math.max(0.05, y));
    }
  };
  const hold = (on: boolean) => {
    if (learnMode) return;
    const ids = B ? [A.id, B.id] : [A.id];
    if (on) { holding.current = ids; for (const id of ids) punup.press(id, B ? 0.5 : 1); apply(pt.x, pt.y); }
    else { for (const id of holding.current) punup.release(id); holding.current = []; if (A.y && 'macro' in A.y) punup.macro(A.y.macro, 0.5); }
  };
  const opts = MOVES.map((m) => ({ value: m.id, label: m.label }));
  const xl: [string, string] = B ? [A.label, B.label] : A.x ? A.x.label : ['', ''];
  const yl: [string, string] = B ? ['soft', 'full'] : A.y ? A.y.label : ['soft', 'full'];
  return (
    <div className="punup-xy" data-accent="2">
      <div className="punup-row">
        <Select label="Pad" value={a} options={opts} onChange={(v) => setA(v)} />
        <Select label="Morph with" value={b} options={[{ value: 'none', label: 'Nothing' }, ...opts.filter((o) => o.value !== a)]} onChange={(v) => setB(v)} />
      </div>
      <XYPad label={B ? `${A.label} to ${B.label}` : A.label} x={pt.x} y={pt.y} onHold={hold} held={holding.current.length > 0 && s.held.includes(A.id)}
        display={`${Math.round(pt.x * 100)} · ${Math.round(pt.y * 100)}`} xAxis={xl} yAxis={yl} onChange={apply} />
    </div>
  );
}

function Transition({ learnMode }: { learnMode: boolean }) {
  const s = usePunup();
  const t = MESS_TRANSITIONS.find((x) => x.id === s.transition) ?? MESS_TRANSITIONS[0]!;
  const pos = s.values[t.macro] ?? 0;
  return (
    <div className="punup-nobon" data-accent="1">
      <div className="punup-row">
        <Select label="Transition" value={t.id} options={MESS_TRANSITIONS.map((x) => ({ value: x.id, label: x.name }))} onChange={(v) => punup.setTransition(v)} />
        <Segmented label="Bars" value={String(s.bars)} options={BAR_CHOICES.map((b) => ({ value: String(b), label: String(b) }))} onChange={(v) => punup.setBars(Number(v))} />
      </div>
      <p className="punup-line">{t.line}</p>
      <div className="punup-row">
        <HoldPad label="Run" hint={s.learning === 'run' ? 'Listening…' : midiHint('run', s.midi) ?? `${s.bars} bar${s.bars > 1 ? 's' : ''}, on the bar`} learning={s.learning === 'run'}
          onHold={(on) => { if (!on) return; if (learnMode) punup.learn('run'); else punup.launch(); }} />
        <div className="punup-ride">
          <Slider label="Ride it" value={learnMode ? s.ride : Math.max(s.ride, pos)} min={0} max={1} step={0.001} display={`${Math.round(pos * 100)}%`}
            onChange={(v) => { if (learnMode) punup.learn('ride'); else punup.ride(v); }} defaultValue={0} />
        </div>
      </div>
    </div>
  );
}

function Strip() {
  const s = usePunup();
  return (
    <span className="punup-strip">
      <span className="punup-held">{s.held.length ? s.held.map((h) => moveById(h)?.label).join(' + ') : s.attached ? 'ready' : 'off'}</span>
      <PillButton size="sm" danger onClick={() => punup.dry()}>Back to dry</PillButton>
    </span>
  );
}

/** How the surface is laid out (design pass punup-surface): the pads and nobon first, the punch row first, or a compact
 *  strip (the punch row, the transition and Back to dry only). */
export type PunupLayout = 'pad' | 'punch' | 'strip';
export const PUNUP_LAYOUTS: readonly { id: PunupLayout; label: string }[] = [
  { id: 'pad', label: 'Pad first' }, { id: 'punch', label: 'Punch row first' }, { id: 'strip', label: 'Compact strip' },
];

/** The body: shared by the pop and the standalone page. `keys` false leaves the keyboard alone (a second copy). */
export function PunupBody({ path = '', layout = 'pad', keys = true }: { path?: string; layout?: PunupLayout; keys?: boolean }) {
  const s = usePunup();
  const { state: comfort } = useComfort();
  const calm = comfort.reduceMotion || comfort.performance || comfort.calm;
  const root = useRef<HTMLDivElement>(null);
  const [learnMode, setLearnMode] = useState(false);
  useMoveKeys(root, path, keys);
  useEffect(() => { punup.tidy(); if (Object.keys(s.midi).length) punup.wakeMidi(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const targets = useMemo(() => punup.targets(), [s.attached, s.target]); // eslint-disable-line react-hooks/exhaustive-deps
  const mix = MOVES.filter((m) => m.side === 'mix'), tape = MOVES.filter((m) => m.side === 'tape');
  const peakDb = s.peak > 0 ? 20 * Math.log10(s.peak) : -Infinity;
  return (
    <div ref={root} className="punup" data-layout={layout} data-calm={calm ? '' : undefined}>
      <div className="punup-row punup-top">
        <Select label="Plays on" value={s.target} options={targets.map((t) => ({ value: t.id, label: t.name }))} onChange={(v) => punup.attach(v)} />
        <Segmented label="Quantise" value={String(s.grid)} options={[{ value: '0', label: 'Free' }, { value: '1', label: 'Beat' }, { value: '4', label: 'Bar' }]} onChange={(v) => punup.setGrid(Number(v) as Grid)} />
        <span className="punup-clock" aria-live="polite">{s.running ? `On the transport, ${Math.round(s.bpm)} BPM` : `Free, ${Math.round(s.bpm)} BPM`}</span>
        {!s.attached && <PillButton size="sm" onClick={() => punup.attach()}>Start</PillButton>}
        <PillButton className="punup-dry" danger onClick={() => punup.dry()} title="Every move, transition and tail out at once (Shift+Backspace)">Back to dry</PillButton>
      </div>
      {s.problem && <p className="punup-problem">{s.problem}</p>}
      <div className="punup-main">
        <Transition learnMode={learnMode} />
        {layout !== 'strip' && <XY learnMode={learnMode} />}
      </div>
      <div className="punup-punch" data-accent="3">
        <div className="punup-side" data-side="mix"><PadGrid label="Punch-ins: the whole mix" columns={mix.length}>{mix.map((m) => <MovePad key={m.id} m={m} learnMode={learnMode} />)}</PadGrid></div>
        <div className="punup-side" data-side="tape"><PadGrid label="Punch-ins: the tape lane" columns={tape.length + 2}>
          {tape.map((m) => <MovePad key={m.id} m={m} learnMode={learnMode} />)}
          <HoldPad label="Slower" hint={midiHint('nudge', s.midi) ?? 'nudge'} onHold={(on) => punup.macro('p.nudge', on ? 0 : 0.5)} />
          <HoldPad label="Faster" hint="nudge" onHold={(on) => punup.macro('p.nudge', on ? 1 : 0.5)} />
        </PadGrid></div>
      </div>
      {layout !== 'strip' && <div className="punup-row punup-foot" data-accent="4">
        <span className="punup-label">Performance lane, 8 bars</span>
        <PillButton size="sm" pressed={s.rec === 'armed'} onClick={() => (s.rec === 'armed' ? punup.recStop() : punup.recArm())}>{s.rec === 'armed' ? 'Stop recording' : 'Record'}</PillButton>
        <PillButton size="sm" pressed={s.rec === 'playing'} onClick={() => (s.rec === 'playing' ? punup.recStop() : punup.recPlay())} disabled={!s.takes && s.rec !== 'armed'}>{s.rec === 'playing' ? 'Stop replay' : 'Replay every 8 bars'}</PillButton>
        <PillButton size="sm" onClick={() => punup.recClear()} disabled={!s.takes}>Clear</PillButton>
        <span className="punup-label">{s.takes ? `${s.takes} punch-in${s.takes > 1 ? 's' : ''}` : ''}</span>
        <PillButton size="sm" pressed={learnMode} onClick={() => { setLearnMode(!learnMode); punup.learn(null); }} title="Tap a pad, Run, the ride slider or Back to dry, then move a MIDI control">MIDI learn</PillButton>
        <div className="punup-meter"><LevelMeter label="punup out, under the limiter" level={calm ? 0 : s.peak * 0.7} peak={s.peak} showValue={!calm} /></div>
        <span className="punup-label">{Number.isFinite(peakDb) ? `peak ${peakDb.toFixed(1)} dB, ceiling -1` : 'silent'}</span>
      </div>}
    </div>
  );
}

/** punup as a pop in ozo's DockDeck. Renders nothing until a DockDeck is around it (the shell mounts one). */
export function PunupPop({ path }: { path: string }): ReactNode {
  const deck = useDockDeck();
  if (!deck) return null;
  return (
    <DockWindow id={PUNUP_ID} title="punup" strip={<Strip />} tools={<Strip />} defaultSide="panel" accents={DOCK_ACCENTS} className="punup-pop">
      <PunupBody path={path} />
    </DockWindow>
  );
}
