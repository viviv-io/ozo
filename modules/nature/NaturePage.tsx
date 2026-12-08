// The nature bed's page (#/nature), look C "Scene cards" from the ozo-nature-bed design pass (picked 7 Dec 2026), with
// B's vertical layer strips, which the owner also liked. Scenes as big cards first; under them the XY pad (X time of
// day, Y closeness) with the weather in four steps and Warmth, the seed, and the event pads for playing; then the
// six layer strips. Controls are maia-ui's only. Under Reduce Motion the sparks on the pad hold still.
// The engine is modules/synths/nature (name pending: murum, kirik or lulul).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Collapsible, GlyphMark, HoldPad, LevelMeter, PadGrid, PillButton, Segmented, Slider, XYPad, useReducedMotion, type GlyphPart,
} from 'maia-ui';
import type { MidiEvent } from 'theory';
import { CaptureBar } from '../capture/CaptureBar';
import { changedParams } from '../capture/describe';
import { useCapture } from '../capture/useCapture';
import { useMidiChoice } from '../instruments/useMidiChoice';
import { MidiChip } from '../keys/MidiChip';
import { NatureEngine, type NatureLevel } from '../synths/nature/engine';
import { EVENT_KEYS, LAYERS, PRESETS, WEATHER, activity, nearOf, timeOf, weatherOf, type LayerId } from '../synths/nature/params';
import type { NatureEvent } from '../synths/nature/dsp';
import { EngineTheme } from '../../src/theme/ThemeControls';
import './nature.css';

/* ---------------------------------------------------------------- glyphs for the layers (48 grid, like engines.ts) */
const p = (d: string, x: Partial<GlyphPart> = {}): GlyphPart => ({ el: 'path', a: { d }, ...x } as GlyphPart);
const c = (cx: number, cy: number, r: number, x: Partial<GlyphPart> = {}): GlyphPart => ({ el: 'circle', a: { cx, cy, r }, ...x } as GlyphPart);
const GLYPHS: Record<LayerId | 'seed' | 'nature', GlyphPart[]> = {
  water: [p('M8 20 q4 -5 8 0 t8 0 t8 0 t8 0'), p('M8 29 q4 -5 8 0 t8 0 t8 0 t8 0', { dim: 0.6 }), c(18, 38, 1.4, { fill: true, detail: true }), c(30, 38, 1.4, { fill: true, detail: true, dim: 0.7 })],
  birds: [p('M8 26 Q15 17 22 25 Q29 17 36 26'), p('M28 34 Q32 30 36 34 Q40 30 42 33', { dim: 0.55, detail: true })],
  insects: [p('M10 30 l3 -6 l3 6 l3 -6 l3 6 l3 -6 l3 6 l3 -6 l3 6'), c(24, 14, 2.2, { fill: true }), p('M22 12 l-4 -4 M26 12 l4 -4', { detail: true })],
  fire: [p('M24 40 C14 38 13 28 19 22 C20 27 23 27 23 23 C23 16 27 12 30 9 C29 16 36 20 35 29 C34 36 30 40 24 40 Z'), c(31, 14, 1.2, { fill: true, detail: true, dim: 0.7 })],
  wind: [p('M8 18 H30 a5 5 0 1 0 -5 -5'), p('M8 26 H38 a5 5 0 1 1 -5 5'), p('M8 34 H22', { dim: 0.55, detail: true })],
  thunder: [p('M12 22 a7 7 0 0 1 9 -9 a9 9 0 0 1 17 3 a6 6 0 0 1 -2 12 H14 a6 6 0 0 1 -2 -6 Z', { dim: 0.7 }), p('M26 28 L21 36 H27 L23 44')],
  seed: [c(24, 24, 9), c(24, 24, 3, { fill: true }), p('M24 8 V12 M24 36 V40 M8 24 H12 M36 24 H40', { detail: true })],
  nature: [p('M8 32 q4 -5 8 0 t8 0 t8 0 t8 0'), p('M11 20 Q16 13 21 19 Q26 13 31 20'), c(37, 12, 2.6, { fill: true }), p('M8 39 q4 -4 8 0 t8 0 t8 0 t8 0', { dim: 0.5 })],
};
const LG = ({ k, size = 18, tint }: { k: keyof typeof GLYPHS; size?: number; tint?: string }) => <GlyphMark parts={GLYPHS[k]} size={size} tint={tint} />;

const LAYER_INFO: Record<LayerId, { name: string; parts: string; hue: string }> = {
  water: { name: 'Water', parts: 'brook, lake lap, rain, waves', hue: '#7cf3ff' },
  birds: { name: 'Birds', parts: 'chorus, calls, an owl at night', hue: '#ffd59a' },
  insects: { name: 'Insects', parts: 'crickets, cicadas, frogs', hue: '#b6f28a' },
  fire: { name: 'Fire', parts: 'crackle, pops, hiss, embers', hue: '#ff9a6b' },
  wind: { name: 'Wind', parts: 'gusts, leaves', hue: '#a99bff' },
  thunder: { name: 'Thunder', parts: 'distant rolls', hue: '#8fb3ff' },
};
const SCENE_INFO: Record<string, { line: string; glyphs: LayerId[] }> = {
  'Campfire': { line: 'Logs, embers, crickets, an owl far off', glyphs: ['fire', 'insects'] },
  'Creek at dawn': { line: 'A brook over stones, the first chorus', glyphs: ['water', 'birds'] },
  'Summer night': { line: 'Crickets, frogs by the pond, warm air', glyphs: ['insects', 'water'] },
  'Rainy forest': { line: 'Rain on leaves, drips, thunder far off', glyphs: ['water', 'thunder'] },
  'Lake at dusk': { line: 'Lapping water, the last calls, first crickets', glyphs: ['water', 'birds'] },
  'Storm rolls in': { line: 'Waves, wind and thunder getting closer', glyphs: ['wind', 'thunder'] },
};
const HUE: Record<string, string> = { bird: '#ffd59a', owl: '#ffd59a', cricket: '#b6f28a', frog: '#b6f28a', pop: '#ff9a6b', gust: '#a99bff', wave: '#7cf3ff', drip: '#7cf3ff', thunder: '#8fb3ff', bubble: '#7cf3ff' };

type Spark = { id: number; left: number; bottom: number; hue: string };

export default function NaturePage() {
  const engine = useMemo(() => new NatureEngine(), []);
  useEffect(() => () => engine.dispose(), [engine]);
  const reduced = useReducedMotion();
  const [v, setV] = useState<Record<string, number>>(() => Object.fromEntries(engine.params.map((s) => [s.id, engine.getParam(s.id)])));
  const [scene, setScene] = useState('');
  const [on, setOn] = useState(false);
  const [lock, setLock] = useState(false);
  const [mute, setMute] = useState<Record<LayerId, number | null>>({ water: null, birds: null, insects: null, fire: null, wind: null, thunder: null });
  const [level, setLevel] = useState<NatureLevel>(engine.level);
  const [volume, setVolume] = useState(0.7);
  const [fired, setFired] = useState('');
  const [sparks, setSparks] = useState<Spark[]>([]);
  const sparkId = useRef(0);
  useEffect(() => { engine.setVolume(volume); }, [engine, volume]);

  const set = useCallback((values: Record<string, number>) => { engine.setParams(values); setV((o) => ({ ...o, ...values })); }, [engine]);
  const loadScene = (name: string) => {
    engine.loadPreset(name);
    setV(Object.fromEntries(engine.params.map((s) => [s.id, engine.getParam(s.id)])));
    setMute({ water: null, birds: null, insects: null, fire: null, wind: null, thunder: null });
    setScene(name);
    if (!on) { engine.run(true); setOn(true); }
  };
  const run = () => { engine.run(!on); setOn(!on); };
  const reseed = () => { if (!lock) set({ seed: 1 + Math.floor(Math.random() * 9998) }); };
  const toggleMute = (id: LayerId) => {
    const key = `${id}.level`, was = mute[id];
    if (was === null) { setMute((m) => ({ ...m, [id]: v[key] ?? 0 })); set({ [key]: 0 }); }
    else { setMute((m) => ({ ...m, [id]: null })); set({ [key]: was }); }
  };

  // Level meter and the events the scene fires: sparks on the pad where they would be.
  useEffect(() => {
    engine.onLevel = setLevel;
    engine.onEvent = (e: NatureEvent) => {
      if (reduced) return;
      const id = ++sparkId.current;
      const y = e.kind === 'bird' || e.kind === 'owl' ? 62 + 28 * Math.random() : e.kind === 'cricket' || e.kind === 'frog' ? 8 + 26 * Math.random() : 20 + 46 * Math.random();
      setSparks((s) => [...s.slice(-14), { id, left: 50 + e.pan * 45, bottom: y, hue: HUE[e.kind] ?? '#fff' }]);
      setTimeout(() => setSparks((s) => s.filter((x) => x.id !== id)), 1500);
    };
    return () => { engine.onLevel = null; engine.onEvent = null; };
  }, [engine, reduced]);

  // Capture takes the bed's output after its limiter, and the events played as notes.
  const cap = useCapture({ tool: 'nature', sources: [engine], describe: () => ({ source: { id: engine.id, name: 'nature bed' }, preset: scene || undefined, changed: changedParams(engine, scene || undefined) }) });
  const fire = (kind: (typeof EVENT_KEYS)[number], vel = 0.85) => { engine.noteOn(kind.note, vel); cap.note(true, kind.note, vel); cap.note(false, kind.note, 0); setFired(kind.label); };
  useMidiChoice(useCallback((ev: MidiEvent) => {
    if (ev.kind !== 'on') return;
    engine.noteOn(ev.note, ev.velocity / 127);
    setFired(EVENT_KEYS.find((k) => k.note === ev.note)?.label ?? 'A bird');
  }, [engine]), cap.raw, 'nature');

  const xy = { time: v['scene.time'] ?? 0, near: v['scene.near'] ?? 0, weather: v['scene.weather'] ?? 0, warmth: v['scene.warmth'] ?? 0 };
  const readout = `${timeOf(xy.time)} · ${nearOf(xy.near)} · ${weatherOf(xy.weather).toLowerCase()}`;
  const marks = PRESETS.slice(0, 4).map((s) => ({ id: s.name, label: s.name, x: s.values['scene.time'] ?? 0, y: s.values['scene.near'] ?? 0, tier: scene === s.name ? ('parent' as const) : undefined }));

  return (
    <EngineTheme engine="nature" label="nature bed">
      <div className="nb" data-reduced={reduced || undefined}>
        <header className="nb-top">
          <div>
            <h1 className="nb-h1"><LG k="nature" size={26} tint="#ffd59a" /> nature bed <span className="nb-pending" title="Name being picked: murum, kirik or lulul">name pending</span></h1>
            <MidiChip scope="nature" scopeName="nature bed" />
            <p className="nb-dim nb-about">Outdoor beds that never loop: water, birds, insects, fire, wind and thunder, all synthesised. Pick a scene, move the pad, change the seed for a new variation.</p>
          </div>
          <div className="nb-top-right">
            <PillButton pressed={on} onClick={run} aria-label={on ? 'Stop the bed' : 'Start the bed'}>{on ? 'Stop bed' : 'Start bed'}</PillButton>
            <div className="nb-meter"><LevelMeter label="Output" level={level.rms} peak={level.peak} /></div>
            <div className="nb-vol"><Slider label="Volume" value={Math.round(volume * 100)} min={0} max={100} defaultValue={70} display={`${Math.round(volume * 100)}%`} effects={false} onChange={(n) => setVolume(n / 100)} /></div>
          </div>
        </header>

        <section className="nb-cards" aria-label="Scenes">
          {PRESETS.map((s) => {
            const info = SCENE_INFO[s.name]!;
            return (
              <button key={s.name} type="button" className={`card nb-scard${scene === s.name ? ' on' : ''}`} aria-pressed={scene === s.name} onClick={() => loadScene(s.name)}>
                <span className="nb-scard-g">{info.glyphs.map((g) => <LG key={g} k={g} size={24} tint={LAYER_INFO[g].hue} />)}</span>
                <span className="nb-scard-n">{s.name}</span>
                <span className="nb-scard-l">{info.line}</span>
              </button>
            );
          })}
        </section>

        <div className="nb-row">
          <section className="card nb-padcard" aria-label="Scene pad">
            <div className="nb-pad">
              <XYPad label="Scene" x={xy.time} y={xy.near} display={readout} effects={false} marks={marks}
                xAxis={['Dawn', 'Night']} yAxis={['Distant, sparse', 'Close, busy']}
                onChange={(x, y) => { set({ 'scene.time': x, 'scene.near': y }); setScene(''); }} />
              <div className="nb-sparks" aria-hidden="true">{sparks.map((s) => <span key={s.id} className="nb-spark" style={{ left: `${s.left}%`, bottom: `${s.bottom}%`, color: s.hue }} />)}</div>
            </div>
            <div className="nb-weather">
              <Segmented label="Weather" showLabel value={weatherOf(xy.weather)} options={WEATHER.map((w) => ({ value: w, label: w }))}
                onChange={(w) => { set({ 'scene.weather': WEATHER.indexOf(w as (typeof WEATHER)[number]) / 4 + 0.12 }); setScene(''); }} />
              <Slider label="Warmth" value={Math.round(xy.warmth * 100)} min={0} max={100} defaultValue={50} effects={false}
                display={xy.warmth > 0.7 ? 'Campfire' : xy.warmth < 0.3 ? 'Cold' : 'Mild'} onChange={(n) => { set({ 'scene.warmth': n / 100 }); setScene(''); }} />
            </div>
            <div className="nb-seed">
              <LG k="seed" size={16} />
              <span className="nb-seed-n">Seed {v['seed']}</span>
              <PillButton size="sm" onClick={reseed} disabled={lock}>New seed</PillButton>
              <PillButton size="sm" pressed={lock} onClick={() => setLock(!lock)}>{lock ? 'Locked' : 'Lock'}</PillButton>
            </div>
          </section>

          <section className="card nb-events" aria-label="Play events">
            <div className="nb-h">Play events</div>
            <PadGrid columns={3} label="Play events">
              {EVENT_KEYS.map((k) => <HoldPad key={k.note} label={k.label} hint={`MIDI ${k.note}`} onHold={(h) => { if (h) fire(k); }} />)}
            </PadGrid>
            <small className="nb-dim">{fired ? `${fired} fired.` : 'Tap a pad or play MIDI: each fires one event. Other keys from C3 up call a bird. Velocity is closeness.'}</small>
          </section>
        </div>

        <section className="card nb-strips" aria-label="Layers">
          {LAYERS.map((id) => {
            const info = LAYER_INFO[id], key = `${id}.level`, muted = mute[id] !== null;
            const busy = on ? (v[key] ?? 0) * activity(id, xy) : 0;
            return (
              <div key={id} className={`nb-strip${muted ? ' muted' : ''}`}>
                <LG k={id} size={20} tint={info.hue} />
                <span className="nb-strip-n" title={info.parts}>{info.name}</span>
                <Slider label={info.name} hideLabel orientation="vertical" value={Math.round((muted ? mute[id]! : v[key] ?? 0) * 100)} min={0} max={100} defaultValue={50} effects={false}
                  onChange={(n) => { if (muted) setMute((m) => ({ ...m, [id]: null })); set({ [key]: n / 100 }); setScene(''); }} />
                <LevelMeter label={`${info.name}: how busy`} level={busy * 0.5} showValue={false} />
                <PillButton size="sm" pressed={muted} onClick={() => toggleMute(id)} aria-label={`Mute ${info.name}`}>M</PillButton>
              </div>
            );
          })}
        </section>

        <Collapsible title="More" meta="shore, air, width, quality" storageKey="nature.more">
          <div className="nb-more">
            <Slider label="Shore" value={Math.round((v['water.shore'] ?? 0) * 100)} min={0} max={100} defaultValue={0} effects={false}
              display={(v['water.shore'] ?? 0) < 0.33 ? 'Brook' : (v['water.shore'] ?? 0) < 0.66 ? 'Lake' : 'Sea'} onChange={(n) => set({ 'water.shore': n / 100 })} />
            <Slider label="Air" value={Math.round((v['space.room'] ?? 0) * 100)} min={0} max={100} defaultValue={35} effects={false} onChange={(n) => set({ 'space.room': n / 100 })} />
            <Slider label="Width" value={Math.round((v['out.width'] ?? 0) * 100)} min={0} max={100} defaultValue={85} effects={false} onChange={(n) => set({ 'out.width': n / 100 })} />
            <Segmented label="Quality" showLabel value={(v['quality'] ?? 0) >= 1 ? 'Light' : 'Full'} options={[{ value: 'Full', label: 'Full' }, { value: 'Light', label: 'Light' }]}
              onChange={(q) => set({ quality: q === 'Light' ? 1 : 0 })} />
          </div>
          <p className="nb-dim">Light halves the brook bubbles and the crickets, for an older iPad or a busy session. {on ? `${level.voices} voices now.` : ''}</p>
        </Collapsible>
        <CaptureBar cap={cap} />
      </div>
    </EngineTheme>
  );
}
