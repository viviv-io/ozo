// nobon's LFOs (cosoc) and its CV out (cevec), as a panel for any page that has a kerek stage node: pick a knob, add
// up to four LFOs (shape, rate or tempo sync, depth, polarity, phase, offset, pulse width, retrigger, fade-in), each
// with a clear On switch whose depth fades in and out. The knob's meter (ModMeter, in the page) shows where the LFOs
// have it. "Send as CV" patches the knob's own value into a kerek slot's mix through a cevec cable with an
// attenuverter. Every control is maia-ui's.
import { LfoScope, Param, PillButton, Segmented, Select, Toggle } from 'maia-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PatchBay, type ModTarget } from '../mod/cv';
import { LFO_DIVISIONS, LFO_SHAPES, LFO_SHAPE_NAMES, type LfoShape, type LfoSpec, lfoSpec, shapeTable } from '../mod/lfo';
import { nobonSource } from '../mod/sources';
import { NOBON_MAX_LFOS, type NobonLfo, type NobonMod } from './macro';
import type { RackNode } from './node';

export interface NobonLfosProps {
  /** The stage node, starting audio if needed. */
  stage: () => RackNode;
  /** The rack the CV out can patch into (its slots' mixes). */
  rack: () => RackNode | null;
  rackSlots: { id: string; label: string }[];
  macros: readonly { id: string; label: string }[];
  mods: Record<string, NobonMod>;
}

const SHAPES = LFO_SHAPES.map((s) => ({ value: s, label: LFO_SHAPE_NAMES[s] }));
const DIVS = LFO_DIVISIONS.map((d) => ({ value: d.label, label: d.label.replace(/\.$/, ' dotted').replace(/T$/, ' triplet') }));
const START: Partial<LfoSpec> = { shape: 'triangle', sync: '1 bar', rate: 0.5, depth: 0.3, polarity: 'bipolar', fade: 0.5 };

export function NobonLfos({ stage, rack, rackSlots, macros, mods }: NobonLfosProps) {
  const [macro, setMacro] = useState(macros[0]?.id ?? '');
  const [lists, setLists] = useState<Record<string, NobonLfo[]>>({});
  const n = useRef(0);
  const list = lists[macro] ?? [];

  const write = (id: string, next: NobonLfo[]) => {
    setLists((l) => ({ ...l, [id]: next }));
    stage().lfos(id, next);
  };
  const edit = (lid: string, p: Partial<LfoSpec> | { on: boolean }) =>
    write(macro, list.map((x) => (x.id !== lid ? x : 'on' in p ? { ...x, on: p.on } : { ...x, spec: { ...x.spec, ...p } })));

  // --- CV out: nobon's knob into a kerek slot's mix (cevec)
  const [cvOn, setCvOn] = useState(false);
  const [cvTo, setCvTo] = useState(rackSlots[0]?.id ?? '');
  const [cvAmt, setCvAmt] = useState(0.5);
  const bay = useMemo(() => new PatchBay(), []);
  const cable = useRef<string | null>(null);
  useEffect(() => {
    if (!cvOn) { if (cable.current) bay.disconnect(cable.current); cable.current = null; return; }
    const node = stage();
    const r = rack();
    if (!r) return;
    const src = nobonSource('nobon', macro, (fn) => node.on(fn as never));
    const offS = bay.addSource(src);
    const slot = cvTo;
    const mixNow = () => r.save().slots.find((s) => s.id === slot)?.mix ?? 0;
    // Its own knob is the base: the cable is a level, so nobon only ever takes the mix down from where it sits.
    const target: ModTarget = { id: `mix:${slot}`, label: `${slot} mix`, min: 0, max: 1, level: true, base: mixNow, set: (v) => r.setMix(slot, v) };
    // The rack's mirror would follow our writes; read the knob once and keep it as the base.
    const base = mixNow();
    target.base = () => base;
    const offT = bay.addTarget(target);
    cable.current = bay.connect('nobon', target.id, { amount: -Math.abs(cvAmt), polarity: 'unipolar' }).id;
    let last = performance.now();
    const id = setInterval(() => { const t = performance.now(); bay.tick((t - last) / 1000); last = t; }, 33);
    return () => {
      // Fade the cable out, then give the slot its knob back.
      if (cable.current) bay.disconnect(cable.current);
      const end = setInterval(() => { const t = performance.now(); bay.tick((t - last) / 1000); last = t; if (!bay.cableList.length) { clearInterval(end); clearInterval(id); r.setMix(slot, base); offT(); offS(); src.dispose(); } }, 33);
      cable.current = null;
    };
    // The amount changes in place (below); a new macro or slot re-patches.
  }, [cvOn, cvTo, macro]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cable.current) bay.set(cable.current, { amount: -Math.abs(cvAmt) }); }, [cvAmt, bay]);

  const mod = mods[macro];
  return (
    <div className="nobon-lfos">
      <div className="fxd-row">
        <Segmented label="Knob" value={macro} options={macros.map((m) => ({ value: m.id, label: m.label }))} onChange={setMacro} />
        <PillButton disabled={list.length >= NOBON_MAX_LFOS} onClick={() => write(macro, [...list, { id: `lfo${++n.current}`, on: true, spec: { ...START } }])}>Add LFO</PillButton>
        <span className="syn-dim">{mod ? `${mod.lfos} on, moving ${Math.round(mod.span[0] * 100)}% to ${Math.round(mod.span[1] * 100)}%` : 'No LFOs on this knob'}</span>
      </div>
      {list.map((l, i) => {
        const s = lfoSpec(l.spec);
        const synced = s.sync !== null;
        return (
          <div key={l.id} className="nobon-lfo" data-on={l.on || undefined}>
            <div className="fxd-row">
              <Toggle label={`LFO ${i + 1}`} checked={l.on} onChange={(on) => edit(l.id, { on })} />
              <LfoScope label={`LFO ${i + 1}: ${LFO_SHAPE_NAMES[s.shape]}`} points={shapeTable(s)} phase={mod?.phases[l.id]} off={!l.on} />
              <Select label="Shape" value={s.shape} options={SHAPES} onChange={(v) => edit(l.id, { shape: v as LfoShape })} />
              <Toggle label="Sync" checked={synced} onChange={(on) => edit(l.id, { sync: on ? '1/4' : null })} />
              {synced && <Select label="Length" value={s.sync!} options={DIVS} onChange={(v) => edit(l.id, { sync: v })} />}
              <Segmented label="Polarity" value={s.polarity} options={[{ value: 'bipolar', label: 'Both ways' }, { value: 'unipolar', label: 'Up only' }]} onChange={(v) => edit(l.id, { polarity: v as LfoSpec['polarity'] })} />
              <Toggle label="Retrigger" checked={s.retrigger} onChange={(retrigger) => edit(l.id, { retrigger })} />
              <PillButton size="sm" danger onClick={() => write(macro, list.filter((x) => x.id !== l.id))}>Remove</PillButton>
            </div>
            <div className="nobon-lfo-params">
              {!synced && <Param variant="slider" label="Rate" min={0.02} max={20} step={0.01} value={s.rate} defaultValue={1} unit="Hz" onChange={(rate) => edit(l.id, { rate })} />}
              <Param variant="slider" label="Depth" min={0} max={1} step={0.01} value={s.depth} defaultValue={0.3} format={(v) => `${Math.round(v * 100)}%`} onChange={(depth) => edit(l.id, { depth })} />
              <Param variant="slider" label="Phase" min={0} max={1} step={0.01} value={s.phase} defaultValue={0} format={(v) => `${Math.round(v * 360)}°`} onChange={(phase) => edit(l.id, { phase })} />
              <Param variant="slider" label="Offset" min={-1} max={1} step={0.01} value={s.offset} defaultValue={0} format={(v) => `${Math.round(v * 100)}%`} onChange={(offset) => edit(l.id, { offset })} />
              <Param variant="slider" label="Fade in" min={0} max={8} step={0.1} value={s.fade} defaultValue={0.5} unit="s" onChange={(fade) => edit(l.id, { fade })} />
              {s.shape === 'square' && <Param variant="slider" label="Pulse width" min={0.02} max={0.98} step={0.01} value={s.pulseWidth} defaultValue={0.5} format={(v) => `${Math.round(v * 100)}%`} onChange={(pulseWidth) => edit(l.id, { pulseWidth })} />}
            </div>
          </div>
        );
      })}
      <div className="fxd-row">
        <Toggle label="Send as CV" checked={cvOn} onChange={setCvOn} />
        <Select label="Into" value={cvTo} options={rackSlots.map((s) => ({ value: s.id, label: `${s.label} mix` }))} onChange={setCvTo} />
        <div className="fxd-mix"><Param variant="slider" label="Amount" min={0} max={1} step={0.01} value={cvAmt} defaultValue={0.5} format={(v) => `${Math.round(v * 100)}%`} onChange={setCvAmt} /></div>
        <span className="syn-dim">The knob's value as a CV cable: it ducks that slot's mix down from where it sits (never above it), fading in and out.</span>
      </div>
    </div>
  );
}
