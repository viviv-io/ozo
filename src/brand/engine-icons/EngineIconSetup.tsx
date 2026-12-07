// Setup's "Engine icons" card: the treatment (A foil sticker, B glass prism, C projected hologram (default), D wireframe
// light), and the hover effect (the 3D tilt and holo foil) on or off and how strong. Hover a preview to try it.
import { Segmented, Slider, Toggle, useReducedMotion } from 'maia-ui';
import { EngineIcon } from './EngineIcon';
import { TREATMENTS, type TreatmentId } from './index';
import { setIconPrefs, useIconPrefs } from './prefs';

const PREVIEW = ['wawaw', 'vovov', 'pipip', 'tumut'];

export function EngineIconSetup() {
  const p = useIconPrefs();
  const reduced = useReducedMotion();
  const pick = TREATMENTS.find((t) => t.id === p.treatment)!;
  return (
    <div className="card stack" data-setup="engine-icons">
      <h3>Engine icons</h3>
      <Segmented label="Engine icon look" value={p.treatment} onChange={(v: TreatmentId) => setIconPrefs({ treatment: v })}
        options={TREATMENTS.map((t) => ({ value: t.id, label: `${t.id} ${t.name}` }))} />
      <div className="row" style={{ gap: 14, padding: '6px 2px' }}>
        {PREVIEW.map((n) => <EngineIcon key={n} engine={n} size={56} interactive label={`${n}, ${pick.name}`} />)}
      </div>
      <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>{pick.note}</p>
      <Toggle label="Holo on hover" description="Icons lean toward the pointer like a card and a negative holo foil plays over them" checked={p.hover} onChange={(v: boolean) => setIconPrefs({ hover: v })} />
      {p.hover && <Slider label="Strength" value={p.intensity} min={0.2} max={1} step={0.05} display={`${Math.round(p.intensity * 100)}%`} onChange={(v: number) => setIconPrefs({ intensity: v })} defaultValue={0.8} />}
      {reduced && <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Reduce Motion is on: icons don’t tilt, and hover shows a still holo instead.</p>}
    </div>
  );
}
