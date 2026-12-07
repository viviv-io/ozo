// rezer's pop: every analog-style filter in one place (fx/effects/analogfilter.ts). A model switch (Ladder, SVF,
// Comb, Formant, ZDF SVF), the response curve on maia-ui's ResponseGraph (drag the handle across for cutoff, up for
// resonance), then one set of controls (cutoff, resonance, drive, mod) that maps onto the chosen model, and only the
// extras that model has. It replaces the Filter and Drive filter pops in the list (their ids open this one). Works on
// a mixer node or a captured buffer, like every effect pop (store.ts). maia-ui controls only; the current pop look.
import { useMemo, useState, useSyncExternalStore } from 'react';
import { ComfortControls, Help, PillButton, ResponseGraph, Segmented, Select, Slider, TabPanel, Tabs, Toggle, formatHz } from 'maia-ui';
import { AF_MODELS, AF_ZDF, afUses } from '../fx/effects/analogfilter';
import type { ParamSpec } from '../synths/engine/types';
import { dbToRes, graphFreqs, resToDb, responseDb } from './analog';
import { Meters, ParamControl, Where, popFor } from './FxPop';
import { fxStore } from './store';
import './fxpops.css';

const TYPE = 'analogfilter';
const FREQS = graphFreqs();
const MODEL_LINE = [
  'A four-pole ladder: the output taken after 1 to 4 stages (6 to 24 dB), as on the Sub 37. Rings into a sine at full resonance.',
  'A state-variable filter: morph slides it from low-pass through band-pass to high-pass. Drive inside squashes the resonance.',
  'A feedback comb that rings at the cutoff and its harmonics. Note tuning snaps it to the nearest note.',
  'Three vowel formants, a to u. Cutoff shifts the whole set; resonance narrows the bands.',
  'The zero-delay state-variable filter: low- and high-pass at 12 or 24 dB, band-pass, notch and peak, with an LFO.',
];

/** A unified param, relabelled for the model where it means something else. */
function shown(spec: ParamSpec, model: number): ParamSpec {
  if (spec.id === 'morph') return { ...spec, label: model === 1 ? 'Morph (low · band · high)' : 'Vowel (a · e · i · o · u)' };
  if (spec.id === 'drive' && model === AF_ZDF) return { ...spec, label: 'Drive (held at 24 dB)' };
  if (spec.id === 'cutoff' && model === 3) return { ...spec, label: 'Formant shift' };
  return spec;
}

export function Body() {
  const store = fxStore(TYPE);
  const s = useSyncExternalStore(store.subscribe, store.get, store.get);
  const v = s.values;
  const model = Math.round(v.model ?? 0);
  const uses = afUses(model);
  const spec = (id: string) => shown(store.spec.def.params.find((p) => p.id === id)!, model);
  const ctl = (id: string) => (uses.has(id) ? <ParamControl key={id} spec={spec(id)} value={v[id] ?? spec(id).default} onChange={(x) => store.setParam(id, x)} /> : null);
  const [tab, setTab] = useState<'filter' | 'mod' | 'out'>('filter');
  const curve = useMemo(() => responseDb(v, FREQS), [v]);
  const cut = v.cutoff ?? 1000, res = v.resonance ?? 0.3;
  return (
    <div className="fxp afp">
      <div className="fxp-row">
        <p className="fxp-dim" style={{ flex: 1 }}>{MODEL_LINE[model]}</p>
        <ComfortControls size="sm" />
      </div>
      <Where store={store} />
      <Meters store={store} />
      <Segmented label="Model" showLabel value={String(model)} onChange={(m) => store.setParam('model', Number(m))}
        options={AF_MODELS.map((m, i) => ({ value: String(i), label: m }))} />
      <ResponseGraph label={`rezer ${AF_MODELS[model]} response`} freqs={FREQS} height={150} range={24} fps={0}
        nodes={[{ id: 'f', freq: cut, gain: resToDb(res), tag: 'f', label: `Cutoff ${formatHz(cut)}, resonance ${Math.round(res * 100)}%` }]}
        curves={[{ db: curve, main: true }]}
        onMove={(_, freq, gain) => { store.setParam('cutoff', Math.round(freq)); store.setParam('resonance', dbToRes(gain)); }} />
      {ctl('cutoff')}{ctl('resonance')}{ctl('drive')}{ctl('mod')}
      <Tabs id="afp-tabs" label="rezer controls" value={tab} wide onChange={setTab}
        tabs={[{ value: 'filter', label: AF_MODELS[model]! }, { value: 'mod', label: 'Mod' }, { value: 'out', label: 'Output' }]} />
      <TabPanel id="afp-tabs" value={tab}>
        <div className="fxp-params">
          {tab === 'filter' && <>
            {ctl('slope')}{ctl('type')}{ctl('placement')}{ctl('tuning')}{ctl('morph')}
            {store.spec.presets.length > 0 && (
              <Select label="Preset" value="" options={[{ value: '', label: 'Pick a starting point…' }, ...store.spec.presets.map((p) => ({ value: p.name, label: p.name }))]}
                onChange={(n) => { if (n) store.preset(n); }} />
            )}
          </>}
          {tab === 'mod' && <>
            {model === AF_ZDF ? <>{ctl('lfoDepth')}{ctl('lfoRate')}{ctl('lfoSync')}{ctl('lfoShape')}{ctl('envAttack')}{ctl('envRelease')}</>
              : <p className="fxp-dim">The LFO is the ZDF SVF's. On this model, modulate cutoff from a cable or the shared LFO (the node's mod inputs).</p>}
          </>}
          {tab === 'out' && <>
            <Toggle label="Bypass" description={s.on ? 'Filter on' : 'Filter bypassed'} checked={!s.on} onChange={(b) => store.setOn(!b)} />
            <Slider label="Dry / wet" value={s.mix} min={0} max={1} step={0.01} defaultValue={1} display={`${Math.round(s.mix * 100)}% wet`} onChange={(m) => store.setMix(m)} />
            {ctl('output')}{ctl('autoGain')}
            <Slider label="Tempo (synced LFO)" value={s.bpm} min={40} max={300} step={1} defaultValue={120} display={`${s.bpm} BPM`} onChange={(b) => store.setTempo(b)} />
            <PillButton size="sm" onClick={() => store.reset()}>Reset to defaults</PillButton>
          </>}
        </div>
      </TabPanel>
      <Help>Drive and resonance are limited at the output (-0.1 dBFS). A captured buffer plays about 7 dB under its saved level and fades in. Closing the pop takes the filter off.</Help>
    </div>
  );
}

export const Strip = popFor(TYPE).Strip!;
export const close = () => fxStore(TYPE).close();
