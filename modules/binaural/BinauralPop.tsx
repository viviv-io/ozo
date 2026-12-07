// dusud · binaural's pop: dusud's grain cloud as six grain streams placed in binaural 3D around your head (spread,
// orbit, height, density), with the binaural-beat layer under it. One cloud per page (globalThis), on the shared mixer's
// AudioContext, into its own channel `pop:binaural`. Nothing sounds until Play; it fades in, and its level is capped.
// Closing the pop fades it out and releases its sources. maia-ui controls only.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ComfortControls, Dropzone, Help, OrbitView, PillButton, PrimaryButton, Select, Slider, TabPanel, Tabs, useComfort } from 'maia-ui';
import { routing } from '../bus';
import { decodeAudio, takeCapture, type Taken } from '../pops/capture';
import { restoreSettings, type BinauralSettings } from './beats';
import { BeatControls } from './BeatControls';
import { BinauralCloud } from './cloud';
import { STREAMS } from './place';
import './binaural.css';

const PREFS = 'ozo.binaural.pop.v1';
const CHANNEL = 'pop:binaural';

interface Snap { running: boolean; source: string; problem: string | null; busy: boolean; v: number }

/** The page's one cloud and its state for the panel (kept across hot updates). */
class PopStore {
  cloud: BinauralCloud | null = null;
  private ch: { remove(): void } | null = null;
  snap: Snap = { running: false, source: 'sasas: Night wind', problem: null, busy: false, v: 0 };
  private subs = new Set<() => void>();
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  get = () => this.snap;
  set(p: Partial<Snap>): void { this.snap = { ...this.snap, ...p, v: this.snap.v + 1 }; for (const f of this.subs) f(); }

  /** The cloud, made on first use (no AudioContext before a click). */
  ensure(): BinauralCloud {
    if (this.cloud) return this.cloud;
    const r = routing();
    const ch = r.channel(CHANNEL, { name: 'dusud · binaural', source: 'other' });
    const c = new BinauralCloud(r.ctx as AudioContext, ch.input);
    const saved = load();
    c.setShape(saved.shape); c.setLevel(saved.level); c.setDensity(saved.density); c.setParam('size', saved.size);
    c.setBeats(restoreSettings(saved.beats));
    c.onChange = () => this.set({ running: c.running });
    this.cloud = c; this.ch = ch;
    return c;
  }
  async play(): Promise<void> {
    const c = this.ensure();
    this.set({ busy: true, problem: null });
    try { await c.start(); } catch (e) { this.set({ problem: `Could not start: ${(e as Error).message}` }); } finally { this.set({ busy: false, running: c.running }); }
  }
  stop(): void { this.cloud?.stop(); this.set({ running: false }); }
  async source(value: string): Promise<void> {
    const c = this.ensure();
    this.set({ busy: true, problem: null });
    try {
      if (value === 'live') { await c.useLive(); this.set({ source: 'the live input (memory only)' }); }
      else if (value === 'capture') await this.take(() => takeCapture(c.ctx, 'dusud-binaural'));
      else { const i = Number(value.slice(7)); await c.useEngine(i); this.set({ source: c.feedNames[i] ?? 'an engine' }); }
    } catch (e) { this.set({ problem: (e as Error).message }); } finally { this.set({ busy: false }); }
  }
  async file(f: File): Promise<void> { const c = this.ensure(); this.set({ busy: true }); try { await this.take(() => decodeAudio(c.ctx, f.name, f)); } finally { this.set({ busy: false }); } }
  private async take(get: () => Promise<Taken>): Promise<void> {
    const t = await get();
    if (!t.ok) { this.set({ problem: t.problem }); return; }
    this.cloud!.useBuffer(t.name, t.channels, t.rate);
    this.set({ source: `${t.name} (${t.seconds.toFixed(1)} s, memory only)` });
  }
  /** The pop closing: fade out, release the sources and the mixer channel. */
  close(): void {
    const c = this.cloud, ch = this.ch;
    if (!c) return;
    c.stop();
    this.cloud = null; this.ch = null;
    setTimeout(() => { c.dispose(); ch?.remove(); }, 1200);
    this.set({ running: false, source: 'sasas: Night wind' });
  }
}

const G = globalThis as unknown as { __ozoBinauralPop?: PopStore };
export const binauralPop: PopStore = (G.__ozoBinauralPop ??= new PopStore());

interface Prefs { shape: { spread: number; height: number; orbit: number }; level: number; density: number; size: number; beats: unknown }
const DEFAULTS: Prefs = { shape: { spread: 0.7, height: 0.35, orbit: 2 }, level: 0.5, density: 30, size: 240, beats: null };
function load(): Prefs {
  try { const p = JSON.parse(localStorage.getItem(PREFS) ?? 'null') as Partial<Prefs> | null; return { ...DEFAULTS, ...(p ?? {}), shape: { ...DEFAULTS.shape, ...(p?.shape ?? {}) } }; } catch { return DEFAULTS; }
}
function save(p: Prefs): void { try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch { /* private mode */ } }

const SOURCES = (names: readonly string[]) => [
  ...names.map((n, i) => ({ value: `engine:${i}`, label: n })),
  { value: 'capture', label: 'The capture buffer' },
  { value: 'live', label: 'Live input (memory only)' },
];

/** Density on a log scale: the slider runs 0..1, grains a second 2..200. */
const dens = { to: (u: number) => 2 * 100 ** u, from: (d: number) => Math.log(Math.max(2, d) / 2) / Math.log(100) };

export function Body() {
  const s = useSyncExternalStore(binauralPop.subscribe, binauralPop.get, binauralPop.get);
  const { state } = useComfort();
  const [p, setP] = useState<Prefs>(load);
  const [src, setSrc] = useState('engine:3');
  const [tab, setTab] = useState<'space' | 'sound' | 'beats'>('space');
  const [beats, setBeats] = useState<BinauralSettings>(() => restoreSettings(p.beats));
  useEffect(() => { save({ ...p, beats: { ...beats, on: false } }); }, [p, beats]);
  const cloud = () => binauralPop.ensure();
  const shape = (k: keyof Prefs['shape'], v: number) => { setP((x) => ({ ...x, shape: { ...x.shape, [k]: v } })); cloud().setShape({ [k]: v }); };
  const beat = (b: BinauralSettings) => { setBeats(b); cloud().setBeats(b); };
  const still = p.shape.orbit === 0;
  const c = binauralPop.cloud;
  return (
    <div className="bin-pop">
      <div className="bin-row">
        {s.running
          ? <PillButton onClick={() => binauralPop.stop()} aria-label="Stop the cloud">Stop</PillButton>
          : <PrimaryButton onClick={() => void binauralPop.play()} disabled={s.busy}>{s.busy ? 'Starting…' : 'Play'}</PrimaryButton>}
        <PillButton size="sm" pressed={still} onClick={() => shape('orbit', still ? 2 : 0)} title="Hold the ring still (the grains stay where they are)">{still ? 'Held still' : 'Hold still'}</PillButton>
        <ComfortControls size="sm" />
      </div>
      <p className="bin-dim">Six grain streams round your head. <b>Best on headphones.</b> It fades in, and its level is capped.</p>
      <Tabs id="bin-tabs" label="dusud · binaural" value={tab} wide onChange={setTab}
        tabs={[{ value: 'space', label: 'Space' }, { value: 'sound', label: 'Sound' }, { value: 'beats', label: 'Beats', meta: beats.on ? 'on' : undefined }]} />
      <TabPanel id="bin-tabs" value={tab}>
        {tab === 'space' && (
          <div className="bin-tab">
            <OrbitView label="Grain streams around you" size={140} still={state.reduceMotion || state.calm}
              dots={() => (c ? c.dots() : Array.from({ length: STREAMS }, (_, k) => ({ id: `s${k}`, x: 0, z: -1 }))).map((d, k) => ({ ...d, label: `stream ${k + 1}` }))}
              caption={c?.spatial === 'equalpower' ? 'Equal-power fallback: CPU high' : s.running ? 'Binaural (HRTF); low end centred' : 'Press Play'} />
            <Slider label="Spread" value={p.shape.spread} min={0} max={1} step={0.01} defaultValue={0.7} display={p.shape.spread >= 0.99 ? 'all round' : `${Math.round(p.shape.spread * 360)}°`} onChange={(v) => shape('spread', v)} />
            <Slider label="Orbit" value={p.shape.orbit} min={-12} max={12} step={0.1} defaultValue={2} display={p.shape.orbit === 0 ? 'still' : `${Math.abs(p.shape.orbit).toFixed(1)} turns a minute ${p.shape.orbit < 0 ? 'left' : 'right'}`} onChange={(v) => shape('orbit', v)} />
            <Slider label="Height" value={p.shape.height} min={0} max={1} step={0.01} defaultValue={0.35} display={`${Math.round(p.shape.height * 100)}%`} onChange={(v) => shape('height', v)} />
            <Help>Below 120 Hz the grains are summed to mono and stay centred, as in 4D.</Help>
          </div>
        )}
        {tab === 'sound' && (
          <div className="bin-tab">
            <Select label="Grains from" value={src} options={SOURCES(c?.feedNames ?? ['gonog: Bowed Drone', 'wawaw: Slow Glass Pad', 'tabat: Thin Pulse Pad', 'sasas: Night wind'])}
              onChange={(v) => { setSrc(v); void binauralPop.source(v); }} />
            <p className="bin-dim">Now: {s.source}</p>
            <Dropzone label="Or drop an audio file" accept="audio/*" hint="Decoded here, in memory; never uploaded or saved." onFiles={(f) => { if (f[0]) void binauralPop.file(f[0]); }} />
            <Slider label="Density" value={dens.from(p.density)} min={0} max={1} step={0.005} defaultValue={dens.from(30)} display={`${Math.round(p.density)} grains a second`}
              onChange={(u) => { const d = dens.to(u); setP((x) => ({ ...x, density: d })); cloud().setDensity(d); }} />
            <Slider label="Grain size" value={p.size} min={20} max={600} step={1} defaultValue={240} display={`${Math.round(p.size)} ms`} onChange={(v) => { setP((x) => ({ ...x, size: v })); cloud().setParam('size', v); }} />
          </div>
        )}
        {tab === 'beats' && <div className="bin-tab"><BeatControls value={beats} onChange={beat} name="Beat layer" /></div>}
      </TabPanel>
      {s.problem && <p className="bin-msg" role="status">{s.problem}</p>}
      <Slider label="Level" value={p.level} min={0} max={1} step={0.01} defaultValue={0.5} display={`${Math.round(p.level * 100)}% (capped)`} onChange={(v) => { setP((x) => ({ ...x, level: v })); cloud().setLevel(v); }} />
    </div>
  );
}

export function Strip() {
  const s = useSyncExternalStore(binauralPop.subscribe, binauralPop.get, binauralPop.get);
  return (
    <span className="bin-strip">
      {s.running ? <PillButton size="sm" onClick={() => binauralPop.stop()}>Stop</PillButton> : <PillButton size="sm" onClick={() => void binauralPop.play()}>Play</PillButton>}
      <span>{s.running ? 'grains round your head' : 'dusud · binaural'}</span>
    </span>
  );
}

export const close = () => binauralPop.close();
