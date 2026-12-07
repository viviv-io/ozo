// Mounting Space on an engine: one call per engine, no per-engine code. `mountSpace(engine, id)` waits for the engine
// to be ready, finds its Master by its analyser (synths/engine/master.ts `masterOf`) and puts a SpaceStage in the
// Master's Space slot (after the FX rack, before the limiter). Then, where the engine can, it places voices too:
//   PolyEngine (wawaw, tabat, ziriz, humuh, gonog, lupul, dusud): a panner per voice slot (`setVoicePan`), spread by
//     slot or pitch, and in 4D each voice swings round with its own phase;
//   tumut: the kit pan map (`setPanMap`, drummer or audience view; the kick stays centre);
//   pipip: tracker channel pans (`setChannelPans`, hard LRRL like an Amiga, half, or soft modern).
// Everything else (vovov, robor, sasas, wubuw, polop, rinir) gets the stage: width, double-track, ensemble, auto-pan,
// reflections, room, ping-pong, 3D and 4D.
//
// The handles live on globalThis (one per engine instance), so a hot update keeps them.
import type { SynthEngine } from '../synths/engine/types';
import { masterOf } from '../synths/engine/master';
import { busRouted } from '../bus/flag';
import { routing } from '../bus/router';
import { CpuMeter } from '../bus/meters';
import { RADIUS, SpaceStage, type SpatialState } from './stage';
import { profileFor, spaceSpec, type SpaceValues } from './params';
import { kitPans, trackerPans, voicePan } from './pan';
import { FOUR_D_KEYS, FOUR_D_LABEL, fourDOn, onFourD, toggleFourD } from './prefs';

/** A dot for the orbit view (maia-ui OrbitView): x -1..1 left/right, z -1..1 front/back, y -1..1 height. */
export interface SpaceDot { id: string; label: string; x: number; z: number; y?: number; color?: string }

export interface SpaceHandle {
  readonly engineId: string;
  /** Null until the engine has started and is ready. */
  readonly stage: SpaceStage | null;
  readonly ready: Promise<SpaceStage>;
  get(id: string): number;
  set(id: string, value: number): void;
  values(): SpaceValues;
  setTempo(bpm: number): void;
  setMonoCheck(on: boolean): void;
  readonly monoCheck: boolean;
  /** 'hrtf', 'equalpower' (the CPU fallback) or 'off'. */
  readonly spatial: SpatialState;
  /** Where the layer and its recent voices are now, for the orbit view. */
  dots(): SpaceDot[];
  /** Back to the engine's profile. */
  reset(): void;
  subscribe(f: () => void): () => void;
}

type Poly = SynthEngine & { setVoicePan?(f: ((slot: number, note: number, slots: number) => number) | null): void; voicePanners?(): readonly StereoPannerNode[] };
type Drums = SynthEngine & { setPanMap?(m: Readonly<Record<string, number>> | null): void };
type Chip = SynthEngine & { setChannelPans?(p: readonly number[] | null): void; readonly channels?: number };

const G = globalThis as { __ozoSpaces?: WeakMap<SynthEngine, SpaceHandle>; __ozoSpaceKeys?: boolean };
const handles = (G.__ozoSpaces ??= new WeakMap());
const store = (id: string) => `ozo.space.${id}`;

function loadSaved(id: string): SpaceValues {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(store(id)) ?? '{}') as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([k, v]) => typeof v === 'number' && spaceSpec(k))) as SpaceValues;
  } catch { return {}; }
}
function save(id: string, values: SpaceValues): void {
  const base = profileFor(id);
  const diff = Object.fromEntries(Object.entries(values).filter(([k, v]) => base[k] !== v));
  try { globalThis.localStorage?.setItem(store(id), JSON.stringify(diff)); } catch { /* private mode */ }
}

export const spaceOf = (engine: SynthEngine): SpaceHandle | undefined => handles.get(engine);

/** Mount Space on an engine (idempotent). `id` is the registry id (it picks the profile and the saved values). */
export function mountSpace(engine: SynthEngine, id: string, opts: { bpm?: number } = {}): SpaceHandle {
  const had = handles.get(engine);
  if (had) return had;
  let values: SpaceValues = { ...profileFor(id), ...loadSaved(id) };
  let stage: SpaceStage | null = null;
  let bpm = opts.bpm ?? 120;
  let mono = false;
  const subs = new Set<() => void>();
  const changed = () => { for (const f of subs) f(); };
  /** Voice slots last struck: note and time, for the view and the 4D voice motion. */
  const struck = new Map<number, { note: number; at: number; pan: number }>();
  let motion: { osc: OscillatorNode[]; gains: GainNode[] } | null = null;

  const poly = engine as Poly, drums = engine as Drums, chip = engine as Chip;

  const placeVoices = () => {
    const mode = Math.round(values['space.spreadMode']!), spread = values['space.spread']!;
    poly.setVoicePan?.((slot, note, slots) => {
      const pan = voicePan(mode, slot, note, slots, spread);
      struck.set(slot, { note, at: performance.now(), pan });
      return pan;
    });
    drums.setPanMap?.(kitPans(Math.round(values['space.kit']!), 1));
    if (chip.setChannelPans) chip.setChannelPans(trackerPans(Math.round(values['space.tracker']!), chip.channels ?? 8));
  };

  /** 4D voice motion: every voice panner swings with its own phase (two shared oscillators, two gains per voice). */
  const moveVoices = () => {
    const pans = poly.voicePanners?.() ?? [];
    const ctx = engine.context;
    const depth = (fourDOn() ? values['space.4d']! : 0) * values['space.spread']!;
    if (!ctx || !pans.length || depth <= 0 || values['space.3d']! >= 0.5) {
      if (motion) { for (const o of motion.osc) { try { o.stop(); } catch { /* stopped */ } } for (const g of motion.gains) g.disconnect(); motion = null; }
      return;
    }
    const hz = stage ? stageHz(stage) : bpm / 60 / 32;
    if (!motion) {
      const s = ctx.createOscillator(), c = ctx.createOscillator();
      c.setPeriodicWave(ctx.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0])));
      const gains: GainNode[] = [];
      pans.forEach((p, i) => {
        const ph = (i / pans.length) * Math.PI * 2;
        const gs = ctx.createGain(), gc = ctx.createGain();
        gs.gain.value = Math.cos(ph); gc.gain.value = Math.sin(ph);
        const amt = ctx.createGain();
        amt.gain.value = 0;
        s.connect(gs).connect(amt); c.connect(gc).connect(amt);
        amt.connect(p.pan);
        gains.push(gs, gc, amt);
      });
      const t0 = ctx.currentTime + 0.02;
      s.start(t0); c.start(t0);
      motion = { osc: [s, c], gains };
    }
    for (const o of motion.osc) o.frequency.setTargetAtTime(hz * 2, ctx.currentTime, 0.1);
    motion.gains.forEach((g, i) => { if (i % 3 === 2) g.gain.setTargetAtTime(0.45 * depth, ctx.currentTime, 0.1); });
  };

  const roomSend = (amount: number): boolean => {
    if (!busRouted()) return false;
    try {
      const r = routing();
      if (engine.context !== (r.ctx as unknown)) return false;
      const ch = `inst:${id}`;
      r.update((g) => {
        if (amount > 0) g.send(ch, 'bus:reverb', { db: Math.max(-60, 20 * Math.log10(amount * 0.6)), pre: false, on: true });
        else g.unsend(ch, 'bus:reverb');
      });
      return true;
    } catch { return false; }
  };

  const ready = engine.ready.then(() => {
    const m = masterOf(engine.analyser);
    if (!m) throw new Error(`space: ${id} has no master to mount on`);
    stage = new SpaceStage(m.context, { engineId: id, values, bpm, roomSend: (a) => roomSend(a) });
    stage.onSpatial(() => changed());
    m.setSpace(stage);
    placeVoices();
    moveVoices();
    watchCpu(m.context);
    changed();
    return stage;
  });
  ready.catch((e: unknown) => console.warn(String(e)));
  placeVoices();

  const handle: SpaceHandle = {
    engineId: id,
    get stage() { return stage; },
    ready,
    get: (k) => values[k] ?? spaceSpec(k)?.default ?? 0,
    set(k, v) {
      const spec = spaceSpec(k);
      if (!spec) throw new Error(`space: no param ${k}`);
      values = { ...values, [k]: Math.min(spec.max, Math.max(spec.min, v)) };
      stage?.set(k, values[k]!);
      if (/spread|kit|tracker/.test(k)) placeVoices();
      if (/spread|4d|3d|pathBars/.test(k)) moveVoices();
      save(id, values);
      changed();
    },
    values: () => ({ ...values }),
    setTempo(b) { bpm = b; stage?.setTempo(b); moveVoices(); },
    setMonoCheck(on) { mono = on; stage?.setMonoCheck(on); changed(); },
    get monoCheck() { return mono; },
    get spatial() { return stage?.spatialState ?? 'off'; },
    dots() {
      const out: SpaceDot[] = [];
      const src = stage?.sources();
      const norm = RADIUS * 1.25;
      if (src) src.forEach((p, i) => out.push({ id: `${id}:${i}`, label: `${id} ${i ? 'right' : 'left'}`, x: p.x / norm, z: p.z / norm, y: p.y / norm, color: i ? 'var(--track-2)' : 'var(--track-1)' }));
      const now = performance.now();
      const depth = (fourDOn() ? values['space.4d']! : 0) * values['space.spread']!;
      const th = stage?.thetaNow() ?? 0;
      const n = poly.voicePanners?.().length ?? 0;
      for (const [slot, s] of struck) {
        if (now - s.at > 4000) continue;
        const x = Math.max(-1, Math.min(1, s.pan + (n ? 0.45 * depth * Math.sin(th * 2 + (slot / n) * Math.PI * 2) : 0)));
        out.push({ id: `${id}:v${slot}`, label: `voice ${slot + 1}`, x, z: -0.35, color: 'var(--track-4)' });
      }
      if (!out.length) out.push({ id: `${id}:c`, label: id, x: values['space.3d']! >= 0.5 ? values['space.x']! : 0, z: values['space.3d']! >= 0.5 ? values['space.z']! : -0.5 });
      return out;
    },
    reset() {
      values = profileFor(id);
      for (const [k, v] of Object.entries(values)) stage?.set(k, v);
      placeVoices(); moveVoices(); save(id, values); changed();
    },
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
  };
  handles.set(engine, handle);
  allHandles.add(handle);
  onFourD(() => { stage?.refreshSpatial(); moveVoices(); changed(); });
  registerShortcut();
  return handle;
}

const stageHz = (s: SpaceStage): number => {
  const bars = [2, 4, 8, 16][Math.round(s.get('space.pathBars'))] ?? 8;
  return s.tempo / 60 / (bars * 4);
};

// ---- CPU: drop to equal-power panning while the audio thread is struggling -------------------------------------

const cpuWatch = new WeakMap<BaseAudioContext, true>();
/** Every stage on a context, so the CPU watch can switch them together. */
const stagesOn = (ctx: BaseAudioContext): SpaceStage[] => {
  const out: SpaceStage[] = [];
  for (const h of allHandles) if (h.stage && h.stage.context === ctx) out.push(h.stage);
  return out;
};
const allHandles = new Set<SpaceHandle>();

function watchCpu(ctx: AudioContext): void {
  if (cpuWatch.has(ctx) || typeof setInterval !== 'function') return;
  cpuWatch.set(ctx, true);
  const meter = new CpuMeter(ctx);
  let hot = 0, cool = 0, fallback = false;
  setInterval(() => {
    const r = meter.read();
    const heavy = (r.load !== null && r.load > 0.85) || r.drift < -0.08;
    const light = (r.load === null || r.load < 0.5) && r.drift > -0.02;
    hot = heavy ? hot + 1 : 0;
    cool = light ? cool + 1 : 0;
    if (!fallback && hot >= 2) { fallback = true; for (const s of stagesOn(ctx)) s.setFallback(true); }
    else if (fallback && cool >= 8) { fallback = false; for (const s of stagesOn(ctx)) s.setFallback(false); }
  }, 1500);
}

// ---- The 4D shortcut -------------------------------------------------------------------------------------------

function registerShortcut(): void {
  if (G.__ozoSpaceKeys || typeof window === 'undefined') return;
  G.__ozoSpaceKeys = true;
  const reg = (globalThis as { __ozoShortcuts?: { register(d: unknown): () => void } }).__ozoShortcuts;
  const def = { id: 'space.4d', label: `${FOUR_D_LABEL}: on / off`, description: 'Sounds move around you over time (best on headphones). Remembered on this machine.', scope: 'global', group: 'Audio', keys: FOUR_D_KEYS, keywords: ['4d', 'space', 'spatial', 'binaural', '3d'], run: toggleFourD };
  if (reg) { reg.register(def); return; }
  window.addEventListener('keydown', (e) => {
    if (e.altKey && (e.metaKey || e.ctrlKey) && (e.code === 'Digit4')) { e.preventDefault(); toggleFourD(); }
  });
}
