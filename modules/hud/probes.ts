// The HUD's collectors (browser only, no React). Sources register here, so the HUD never imports a page:
//   - voiceSources: anything that plays notes adds a reader (the Instruments host does).
//   - audioContexts: contexts to watch for load and dropouts (the bus's shared context is found on its own).
// Collecting starts when the HUD opens and stops when it closes: nothing runs while it's hidden.
import { DriftDropouts, FrameStats, LongTasks, browserUnderruns, type Snapshot } from './stats';

export interface VoiceSource { name: () => string; voices: () => number; held: () => number }
interface ProbeHub { voices: Set<() => VoiceSource[]>; contexts: Set<WeakRef<BaseAudioContext>> }
const G = globalThis as { __ozoHudProbes?: ProbeHub };
const hub: ProbeHub = G.__ozoHudProbes ??= { voices: new Set(), contexts: new Set() };

/** Add a voice reader (returns its removal). A reader returns one row per engine it plays. */
export function addVoiceSource(read: () => VoiceSource[]): () => void { hub.voices.add(read); return () => { hub.voices.delete(read); }; }
/** Watch an AudioContext for load and dropouts while the HUD is open. Held weakly. */
export function watchContext(ctx: BaseAudioContext): void {
  for (const r of hub.contexts) if (r.deref() === ctx) return;
  hub.contexts.add(new WeakRef(ctx));
}

interface Meter { read(wall?: number): { load: number | null; drift: number; source: 'capacity' | 'drift' }; dispose(): void }
interface Loud { read(now?: number): { momentary: number; shortTerm: number } }
export interface BusHooks {
  /** The bus's shared context when routing has started (never starts it). */
  context(): AudioContext | null;
  meter(ctx: AudioContext): Meter;
  loudness(): Loud | null;
}

export class HudCollector {
  private frames = new FrameStats();
  private long = new LongTasks();
  private drops = new WeakMap<BaseAudioContext, DriftDropouts>();
  private meters = new Map<BaseAudioContext, Meter>();
  private raf = 0;
  private obs: PerformanceObserver | null = null;
  private longFallback = true;
  constructor(private bus: BusHooks) {}

  start(): void {
    const tick = (t: number) => {
      const prev = this.frames.worst();
      this.frames.push(t);
      if (this.longFallback && this.frames.worst() > 50 && this.frames.worst() !== prev) this.long.add(performance.now(), this.frames.worst());
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    try {
      if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
        this.obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) this.long.add(e.startTime, e.duration); });
        this.obs.observe({ type: 'longtask', buffered: false });
        this.longFallback = false;
      }
    } catch { /* fallback: long frames stand in for long tasks */ }
  }
  stop(): void {
    cancelAnimationFrame(this.raf); this.obs?.disconnect(); this.obs = null;
    for (const m of this.meters.values()) m.dispose();
    this.meters.clear();
  }

  private contexts(): AudioContext[] {
    const out = new Set<AudioContext>();
    const b = this.bus.context(); if (b) out.add(b);
    for (const r of [...hub.contexts]) { const c = r.deref(); if (!c) hub.contexts.delete(r); else if (c instanceof AudioContext && c.state !== 'closed') out.add(c); }
    return [...out];
  }

  snapshot(): Snapshot {
    const now = performance.now();
    let load: number | null = null, drift: number | null = null, source: Snapshot['audio']['source'] = 'none', dropouts = 0, underruns: number | null = null, latency: number | null = null;
    const ctxs = this.contexts();
    for (const c of ctxs) {
      let m = this.meters.get(c);
      if (!m) { m = this.bus.meter(c); this.meters.set(c, m); }
      const r = m.read();
      if (c.state === 'running') {
        if (r.load != null) { load = Math.max(load ?? 0, r.load); source = 'capacity'; }
        drift = drift == null ? r.drift : Math.min(drift, r.drift);
        if (source === 'none') source = 'drift';
      }
      let d = this.drops.get(c); if (!d) { d = new DriftDropouts(); this.drops.set(c, d); }
      dropouts += d.push(r.drift);
      const u = browserUnderruns((c as unknown as { playbackStats?: unknown; playoutStats?: unknown }).playbackStats ?? (c as unknown as { playoutStats?: unknown }).playoutStats);
      if (u != null) underruns = (underruns ?? 0) + u;
      const l = (c.baseLatency || 0) + ((c as AudioContext).outputLatency || 0);
      if (l) latency = Math.max(latency ?? 0, l * 1000);
    }
    const lt = this.long.summary(now);
    const pm = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    const voices = [...hub.voices].flatMap((f) => { try { return f(); } catch { return []; } }).map((v) => ({ name: v.name(), voices: v.voices(), held: v.held() }));
    const loud = this.bus.loudness()?.read(now) ?? null;
    return {
      audio: { load, source, drift, dropouts, underruns, contexts: ctxs.length, latencyMs: latency },
      main: { fps: this.frames.fps(), worstFrame: this.frames.worst(), longTasks: lt.count, longest: lt.longest, busy: lt.busy },
      memory: { used: pm?.usedJSHeapSize ?? null, limit: pm?.jsHeapSizeLimit ?? null },
      voices,
      lufs: loud ? { momentary: loud.momentary, shortTerm: loud.shortTerm } : null,
    };
  }
}
