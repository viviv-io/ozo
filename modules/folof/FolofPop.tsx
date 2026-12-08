// The folof look pop: pick a preset, set its strength, watch it in a 3:4 window. maia-ui controls only; dark only.
// Behind the Experimental switch (FolofLayer draws nothing when it is off, and the pop says how to turn it on).
import { useState } from 'react';
import { ExperimentalToggle, Note, Select, Slider, useExperimental } from 'maia-ui';
import { FolofLayer } from './FolofLayer';
import { DEFAULT_PRESET, PRESETS, presetById } from './presets';
import './folof.css';

const KEY = 'ozo.folof.pop.preset';

/** Pop used to default to voxel-chrome; a saved chrome id still latches — migrate to DEFAULT_PRESET. */
function popPreset(): string {
  const saved = localStorage.getItem(KEY);
  if (!saved || saved === 'voxel-chrome') {
    if (saved === 'voxel-chrome') localStorage.setItem(KEY, DEFAULT_PRESET);
    return DEFAULT_PRESET;
  }
  return presetById(saved) ? saved : DEFAULT_PRESET;
}

export function Body() {
  const { on } = useExperimental();
  const [id, setId] = useState(popPreset);
  const [strength, setStrength] = useState(() => presetById(id)?.strength ?? 0.7);
  const pick = (v: string) => { localStorage.setItem(KEY, v); setId(v); setStrength(presetById(v)?.strength ?? 0.7); };
  return (
    <div className="folof-pop">
      <Select label="Look" value={id} onChange={pick} options={PRESETS.filter((p) => !p.experimental).map((p) => ({ value: p.id, label: p.name }))} />
      <Slider label="Strength" value={strength} min={0} max={1} step={0.01} display={`${Math.round(strength * 100)}%`} defaultValue={presetById(id)?.strength ?? 0.7} onChange={setStrength} />
      <div className="folof-pop-stage">
        {on ? <FolofLayer key={id} preset={id} strength={strength} className="folof-pop-canvas" label={`folof look: ${presetById(id)?.name ?? id}`} /> : (
          <Note>folof looks are experimental. Turn Experimental on to see them here. <ExperimentalToggle /></Note>
        )}
      </div>
    </div>
  );
}

export function Strip() { return <span className="folof-strip">{presetById(popPreset())?.name ?? 'folof look'}</span>; }
