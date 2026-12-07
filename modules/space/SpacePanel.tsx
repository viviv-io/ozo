// The compact Space panel every engine shows: width, voice spread, auto-pan, room, the 3D position pad, the
// "Experimental · 4D" quick toggle with its orbit view, and a mono check. maia-ui controls only.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Badge, OrbitView, PaneGroup, PillButton, Segmented, Select, Slider, Toggle, XYPad, useReducedMotion } from 'maia-ui';
import type { SynthEngine } from '../synths/engine/types';
import { mountSpace, type SpaceHandle } from './mount';
import { KIT_VIEWS, PAN_RATES, PATHS, ROOM_TYPES, SPREAD_MODES, TRACKER_PANS } from './params';
import { FOUR_D_LABEL, fourDOn, onFourD, setFourD } from './prefs';
import './space.css';

export function useFourD(): boolean {
  return useSyncExternalStore((f) => onFourD(f), fourDOn, () => true);
}

function useHandle(engine: SynthEngine, id: string): SpaceHandle {
  const h = useMemo(() => mountSpace(engine, id), [engine, id]);
  const [, bump] = useState(0);
  useEffect(() => h.subscribe(() => bump((n) => n + 1)), [h]);
  return h;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const opts = (list: readonly string[]) => list.map((label, i) => ({ value: String(i), label }));

/** The Space panel for one engine (or a layer: pass its own engine and id). `bpm` keeps the moves on the beat. */
export function SpacePanel({ engine, id, name, bpm }: { engine: SynthEngine; id: string; name: string; bpm?: number }) {
  const h = useHandle(engine, id);
  const four = useFourD();
  const reduce = useReducedMotion();
  useEffect(() => { if (bpm) h.setTempo(bpm); }, [h, bpm]);
  const g = h.get, set = h.set;
  const three = g('space.3d') >= 0.5;
  const dots = useCallback(() => h.dots().map((d) => ({ ...d, label: d.label.replace(id, name) })), [h, id, name]);
  const kind = (engine as { setPanMap?: unknown }).setPanMap ? 'kit' : (engine as { setChannelPans?: unknown }).setChannelPans ? 'tracker' : (engine as { setVoicePan?: unknown }).setVoicePan ? 'voices' : 'stage';
  const caption = h.spatial === 'equalpower' ? 'CPU high: equal-power panning for now' : four && !three && g('space.4d') > 0 ? `${PATHS[Math.round(g('space.path'))]}, best on headphones` : three ? '3D placement' : 'Stereo';

  return (
    <PaneGroup title="Space">
      <div className="space-panel">
        <div className="space-side">
          <OrbitView label={`${name} in space`} dots={dots} still={reduce} size={140} caption={caption} />
          <div className="space-4d">
            <Toggle label={FOUR_D_LABEL} description="Sounds move around you over time. Low end stays centred. Every engine; remembered on this Mac." checked={four} onChange={setFourD} />
            {four && h.spatial !== 'off' && <Badge tone={h.spatial === 'equalpower' ? 'warn' : 'live'} dot>{h.spatial === 'equalpower' ? 'Equal-power (CPU)' : 'Binaural'}</Badge>}
          </div>
          <PillButton pressed={h.monoCheck} onClick={() => h.setMonoCheck(!h.monoCheck)} title="Hear it summed to mono (a phone speaker, a club PA)">
            {h.monoCheck ? 'Mono check on' : 'Mono check'}
          </PillButton>
        </div>
        <div className="space-controls">
          <Slider label="Width" value={g('space.width')} min={0} max={2} step={0.01} display={pct(g('space.width'))} defaultValue={1} onChange={(v) => set('space.width', v)} />
          {kind === 'voices' && <>
            <Slider label="Voice spread" value={g('space.spread')} min={0} max={1} step={0.01} display={pct(g('space.spread'))} onChange={(v) => set('space.spread', v)} />
            <div className="space-wide"><Segmented label="Spread by" value={String(Math.round(g('space.spreadMode')))} options={opts(SPREAD_MODES)} onChange={(v) => set('space.spreadMode', Number(v))} /></div>
          </>}
          {kind === 'kit' && <div className="space-wide"><Segmented label="Kit view" value={String(Math.round(g('space.kit')))} options={opts(KIT_VIEWS)} onChange={(v) => set('space.kit', Number(v))} /></div>}
          {kind === 'tracker' && <Select label="Channel pan" value={String(Math.round(g('space.tracker')))} options={opts(TRACKER_PANS)} onChange={(v) => set('space.tracker', Number(v))} />}
          {id === 'vox' && <Slider label="Double-track" value={g('space.double')} min={0} max={1} step={0.01} display={pct(g('space.double'))} onChange={(v) => set('space.double', v)} />}
          <Slider label="Ensemble" value={g('space.chorus')} min={0} max={1} step={0.01} display={pct(g('space.chorus'))} onChange={(v) => set('space.chorus', v)} />
          <Slider label="Auto-pan" value={g('space.panDepth')} min={0} max={1} step={0.01} display={pct(g('space.panDepth'))} onChange={(v) => set('space.panDepth', v)} />
          <Select label="Auto-pan rate" value={String(Math.round(g('space.panRate')))} options={opts(PAN_RATES)} onChange={(v) => set('space.panRate', Number(v))} />
          <Slider label={id === 'drums' ? 'Room mics' : 'Reflections'} value={g('space.er')} min={0} max={1} step={0.01} display={pct(g('space.er'))} onChange={(v) => set('space.er', v)} />
          <Slider label="Room" value={g('space.room')} min={0} max={1} step={0.01} display={pct(g('space.room'))} onChange={(v) => set('space.room', v)} />
          <Select label="Room type" value={String(Math.round(g('space.roomType')))} options={opts(ROOM_TYPES)} onChange={(v) => set('space.roomType', Number(v))} />
          <Slider label="Ping-pong" value={g('space.echo')} min={0} max={1} step={0.01} display={pct(g('space.echo'))} onChange={(v) => set('space.echo', v)} />
          {four && !three && <>
            <Slider label="4D depth" value={g('space.4d')} min={0} max={1} step={0.01} display={pct(g('space.4d'))} onChange={(v) => set('space.4d', v)} />
            <Select label="4D path" value={String(Math.round(g('space.path')))} options={opts(PATHS)} onChange={(v) => set('space.path', Number(v))} />
          </>}
          <Toggle label="3D position" description="Place it with the pad (binaural, headphones)." checked={three} onChange={(on) => set('space.3d', on ? 1 : 0)} />
          {three && (
            <XYPad label="Position" x={(g('space.x') + 1) / 2} y={(1 - g('space.z')) / 2} xAxis={['Left', 'Right']} yAxis={['Behind', 'In front']}
              display={`${Math.round(g('space.x') * 100)} · ${Math.round(-g('space.z') * 100)}`}
              onChange={(x, y) => { set('space.x', x * 2 - 1); set('space.z', 1 - y * 2); }} />
          )}
          <div className="space-foot">
            <PillButton onClick={() => h.reset()}>Reset to {name}'s defaults</PillButton>
          </div>
        </div>
      </div>
    </PaneGroup>
  );
}

/** For Setup: the global 4D switch, with what it does. */
export function FourDSetupCard() {
  const four = useFourD();
  return (
    <div className="card stack">
      <h3>Space</h3>
      <Toggle label={FOUR_D_LABEL} description="Every engine's sound moves slowly around you (binaural, best on headphones). Kick, bass and low end stay centred and still. Shortcut ⌘⌥4. Remembered on this Mac." checked={four} onChange={setFourD} />
      <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Reduce Motion keeps the orbit pictures still; the sound is the same. If the audio thread gets busy, 4D drops to cheaper equal-power panning and the Space panel says so.</p>
    </div>
  );
}
