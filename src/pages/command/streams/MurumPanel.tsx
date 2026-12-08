// murum on the stream (the cockpit's special panel): the nature bed under the music, set through sound.murum. Laid out
// like murum's own page (modules/nature/NaturePage.tsx): scenes as cards with their glyphs first, then the XY pad (X time
// of day, Y closeness) with the weather in four steps and Warmth, then a vertical strip per layer. maia-ui controls only.
// A scene sets the pad and the layers from murum's presets; moving anything after makes it "own scene".
import { PillButton, Segmented, Slider, Toggle, XYPad } from 'maia-ui';
import { LAYERS, PRESETS, WEATHER, nearOf, timeOf, weatherOf } from '../../../../modules/synths/nature/params';
import { LAYER_INFO, LG, SCENE_INFO } from '../../../../modules/nature/murumLook';
import type { StreamSound } from '../../../../modules/broadcast/sound';
import { NotConnected } from './SoundPanel';
import type { SoundPatch } from './useSound';
import { engineStyle } from './engineColor';

/** A scene's values as sound.murum fields. */
export function sceneValues(name: string): Partial<StreamSound['murum']> | null {
  const p = PRESETS.find((x) => x.name === name);
  if (!p) return null;
  const v = p.values;
  return {
    scene: p.name, time: v['scene.time'] ?? 0, near: v['scene.near'] ?? 0, weather: v['scene.weather'] ?? 0, warmth: v['scene.warmth'] ?? 0,
    layers: Object.fromEntries(LAYERS.map((l) => [l, v[`${l}.level`] ?? 0])) as StreamSound['murum']['layers'],
  };
}

export function MurumPanel({ s, change, connected }: { s: StreamSound; change: (p: SoundPatch) => void; connected: boolean | null }) {
  const m = s.murum;
  const set = (p: Partial<StreamSound['murum']>, keepScene = false) => change({ murum: keepScene ? p : { ...p, scene: null } });
  const readout = `${timeOf(m.time)} · ${nearOf(m.near)} · ${weatherOf(m.weather).toLowerCase()}`;
  const marks = PRESETS.slice(0, 4).map((p) => ({ id: p.name, label: p.name, x: p.values['scene.time'] ?? 0, y: p.values['scene.near'] ?? 0, tier: m.scene === p.name ? ('parent' as const) : undefined }));
  return (
    <div className="ck-murum" data-off={m.on ? undefined : ''} data-engine="murum" style={engineStyle('murum')}>
      <NotConnected connected={connected} />
      <div className="ck-murum-top">
        <Toggle label="Nature bed on the stream" description={m.on ? `${m.scene ?? 'Own scene'} under the music` : 'Off: no water, birds or fire under the music'} checked={m.on} onChange={(on) => set({ on }, true)} />
        <Slider label="Level" value={m.level} min={0} max={1} step={0.01} defaultValue={0.35} effects={false} display={`${Math.round(m.level * 100)}%`} onChange={(level) => set({ level }, true)} />
      </div>
      <div className="ck-scenes" role="group" aria-label="Scenes">
        {PRESETS.map((p) => {
          const info = SCENE_INFO[p.name];
          const on = m.scene === p.name;
          return (
            <PillButton key={p.name} pressed={on} className="ck-scene" title={info?.line} onClick={() => { const v = sceneValues(p.name); if (v) change({ murum: v }); }}>
              <span className="ck-scene-g" aria-hidden="true">{info?.glyphs.map((g) => <LG key={g} k={g} size={16} tint={LAYER_INFO[g].hue} />)}</span>
              {p.name}
            </PillButton>
          );
        })}
      </div>
      <div className="ck-murum-pad">
        <XYPad label="Scene" x={m.time} y={m.near} display={readout} effects={false} marks={marks} xAxis={['Dawn', 'Night']} yAxis={['Distant, sparse', 'Close, busy']}
          onChange={(time, near) => set({ time, near })} />
        <Segmented label="Weather" showLabel value={weatherOf(m.weather)} options={WEATHER.map((w) => ({ value: w, label: w }))}
          onChange={(w) => set({ weather: WEATHER.indexOf(w as (typeof WEATHER)[number]) / 4 + 0.12 })} />
        <Slider label="Warmth" value={m.warmth} min={0} max={1} step={0.01} defaultValue={0.5} effects={false}
          display={m.warmth > 0.7 ? 'Campfire' : m.warmth < 0.3 ? 'Cold' : 'Mild'} onChange={(warmth) => set({ warmth })} />
      </div>
      <div className="ck-murum-strips" role="group" aria-label="Layers">
        {LAYERS.map((id) => {
          const info = LAYER_INFO[id];
          return (
            <div key={id} className="ck-murum-strip" title={info.parts}>
              <LG k={id} size={18} tint={info.hue} />
              <Slider label={info.name} hideLabel orientation="vertical" value={m.layers[id]} min={0} max={1} step={0.01} defaultValue={0.5} effects={false}
                display={`${Math.round(m.layers[id] * 100)}%`} onChange={(n) => set({ layers: { ...m.layers, [id]: n } })} />
              <span className="ck-murum-strip-n">{info.name}</span>
            </div>
          );
        })}
      </div>
      <p className="dim ck-note">Open murum's own page (#/murum) to hear a scene here first; these settings go to the stream only.</p>
    </div>
  );
}
