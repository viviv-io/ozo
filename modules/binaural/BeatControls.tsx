// The binaural-beat controls, one component for every place that has a beat layer: dusud · binaural's pop (under its
// grain cloud) and Generate (the flow engine's own layer, setBinaural). On/off, the band presets (delta to gamma, and
// Follow where the music's energy can drive it), carrier, beat and level, with the headphones note. maia-ui only.
import { Help, Segmented, Slider, Toggle } from 'maia-ui';
import { BANDS, type BinauralSettings, type BrainBand } from './beats';

type Band = BrainBand | 'follow';
const ORDER: readonly BrainBand[] = ['delta', 'theta', 'alpha', 'beta', 'gamma'];

/** The band's word and range, for the beat slider's readout. */
export function beatWords(s: BinauralSettings): string {
  if (s.band === 'follow') return 'follows the music (2 to 18 Hz)';
  const b = BANDS[s.band];
  return `${s.beat.toFixed(1)} Hz · ${b.label}`;
}

export interface BeatControlsProps {
  value: BinauralSettings;
  onChange: (next: BinauralSettings) => void;
  /** Offer Follow (the beat moves with the music's energy). Generate has it; the pop has no energy to follow. */
  follow?: boolean;
  /** Prefix for the control names, so two sets on one page stay apart for screen readers. */
  name?: string;
}

export function BeatControls({ value, onChange, follow = false, name = 'Binaural beats' }: BeatControlsProps) {
  const set = (p: Partial<BinauralSettings>) => onChange({ ...value, ...p });
  const bands = [...ORDER.map((b) => ({ value: b as Band, label: b[0]!.toUpperCase() + b.slice(1) })), ...(follow ? [{ value: 'follow' as Band, label: 'Follow' }] : [])];
  const range = value.band === 'follow' ? [2, 18] as const : BANDS[value.band].range;
  return (
    <div className="bin-beats" role="group" aria-label={name}>
      <Toggle label={name} description="A low tone in each ear, a few hertz apart. Off until you turn it on; it fades in quietly." checked={value.on} onChange={(on) => set({ on })} />
      <Segmented label={`${name}: band`} value={value.band as Band} options={bands}
        onChange={(band) => set(band === 'follow' ? { band } : { band, beat: BANDS[band].beat })} />
      <Slider label="Carrier" value={value.carrier} min={100} max={500} step={1} defaultValue={200} display={`${Math.round(value.carrier)} Hz`} onChange={(carrier) => set({ carrier })} />
      <Slider label="Beat" value={Math.min(range[1], Math.max(range[0], value.beat))} min={range[0]} max={range[1]} step={0.1} disabled={value.band === 'follow'}
        display={beatWords(value)} onChange={(beat) => set({ beat })} />
      <Slider label="Beat level" value={value.level} min={0} max={1} step={0.01} defaultValue={0.15} display={`${Math.round(value.level * 100)}% (capped quiet)`} onChange={(level) => set({ level })} />
      <Help>Best on headphones: the beat is the difference between your two ears, so speakers lose it. Keep it quiet, and stop if it feels uncomfortable.</Help>
    </div>
  );
}
