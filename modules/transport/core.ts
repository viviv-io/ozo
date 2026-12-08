// The global transport's core: stop everything that is making sound in this tab, remember what was playing, start it
// again, and Panic when stopping is not enough. Portable on purpose (no globals, no DOM): the browser wiring in
// browser.ts hands it AudioContexts (each behind a gate gain), media elements and named sources, and the tests hand it
// fakes.
//
// Stop all:  every gate fades to silence over FADE_S (no click), then explicit sources pause, media elements pause and
//            every running context is suspended. What was playing is remembered.
// Start:     the remembered contexts resume (gates still silent), then the gates fade back up over RISE_S.
// Panic:     gates cut at once, every source's panic hook runs (voices released, the radio stopped), everything pauses,
//            and nothing is remembered. The next sound anyone starts leaves the stopped state by itself (adopt).
export const FADE_S = 0.06;
export const RISE_S = 0.03;
/** Under this RMS a context counts as silent. */
export const SILENCE = 1e-4;
/** A context that made sound this recently still counts as playing (ms). */
export const ACTIVE_MS = 2000;
/** Two presses of the key within this are Panic (ms). */
export const DOUBLE_MS = 600;

export interface ParamLike {
  value: number;
  cancelScheduledValues(t: number): unknown;
  setValueAtTime(v: number, t: number): unknown;
  linearRampToValueAtTime(v: number, t: number): unknown;
}
/** One AudioContext behind its gate: everything the context plays goes through `gate.gain` first. */
export interface SoundMeta {
  name: string;
  /** "radio station", "engine", "pop", "scene", "node", "demo loop", "folof feed" or "audio". */
  kind: string;
  /** A page or pop it lives in, for people. */
  where?: string;
  /** What Go opens: a route (hash path) and/or a pop id. */
  route?: string;
  pop?: string;
}
export interface GatedContext {
  /** Who made this context (the app's guess; the Locate list shows it). */
  readonly meta?: SoundMeta;
  /** The per-context volume stage (master volume, mute and solo land here, after the gate). */
  readonly master?: { gain: ParamLike };
  /** The browser's own context object (to match a source's `owns`). */
  readonly raw: unknown;
  readonly state: string;
  readonly currentTime: number;
  readonly gate: { gain: ParamLike };
  /** RMS of what the context is playing now (0 when it cannot be read). */
  level(): number;
  suspend(): Promise<void>;
  resume(): Promise<void>;
}
export interface MediaLike {
  currentTime?: number;
  /** A name for the Locate list (the app reads it from the element). */
  meta?: SoundMeta;
  paused: boolean;
  ended?: boolean;
  volume: number;
  pause(): void;
  play(): Promise<void> | void;
}
/** A source that knows better than "its context is running": the radio, say. */
export interface TransportSource {
  id: string;
  label: string;
  playing(): boolean;
  pause(): Promise<void> | void;
  resume(): Promise<void> | void;
  /** Hard stop: release every voice (the default is pause). */
  panic?(): Promise<void> | void;
  /** End it and reset it to the start (the default is panic, then pause). */
  end?(): Promise<void> | void;
  /** What the Locate list shows for it. */
  meta?(): SoundMeta;
  /** The browser context this source plays in, so it is not counted twice. */
  owns?(): unknown;
}
export interface TransportEnv {
  now(): number;
  wait(ms: number): Promise<void>;
}
export type TransportMode = 'playing' | 'stopped' | 'idle';
export interface TransportSnapshot {
  mode: TransportMode;
  /** Playing now, or held to resume while stopped. */
  count: number;
  names: string[];
  /** Master level 0..1 (RMS across contexts), 0 while stopped. */
  level: number;
  /** Master volume 0..1 and whether the master is muted. */
  volume: number;
  muted: boolean;
}
/** One row of the Locate list. */
export interface LocateRow extends SoundMeta {
  id: string;
  muted: boolean;
  soloed: boolean;
  /** Levels cannot be read (a media element not routed through a context). */
  noMeter: boolean;
}

export const realEnv: TransportEnv = { now: () => Date.now(), wait: (ms) => new Promise((r) => setTimeout(r, ms)) };

export class Transport {
  private ctxs = new Set<GatedContext>();
  private media = new Set<MediaLike>();
  private viaCtx = new WeakSet<object>();
  private sources = new Map<string, TransportSource>();
  private panics = new Map<string, () => void>();
  private lastActive = new Map<GatedContext, number>();
  private subs = new Set<() => void>();
  private stopped = false;
  private busy = false;
  private ours = false;
  private stoppedAt = 0;
  private held = { sources: new Set<string>(), ctxs: new Set<GatedContext>(), media: new Set<MediaLike>(), names: [] as string[] };
  private snap: TransportSnapshot = { mode: 'idle', count: 0, names: [], level: 0, volume: 1, muted: false };
  private volume = 1;
  private mutedAll = false;
  private mutedIds = new Set<string>();
  private soloId: string | null = null;
  private ids = new Map<object, string>();
  private seq = 0;
  private mediaVolume = new Map<MediaLike, number>();

  constructor(private env: TransportEnv = realEnv) {}

  // ---------- registration ----------
  addContext(c: GatedContext): () => void { this.ctxs.add(c); this.seedMaster(c); this.refresh(); return () => { this.ctxs.delete(c); this.lastActive.delete(c); this.refresh(); }; }
  addMedia(m: MediaLike): () => void { this.media.add(m); return () => { this.media.delete(m); }; }
  /** A media element that plays through an AudioContext (counted with that context, not on its own). */
  routedMedia(m: object): void { this.viaCtx.add(m); }
  addSource(s: TransportSource): () => void { this.sources.set(s.id, s); this.refresh(); return () => { this.sources.delete(s.id); this.refresh(); }; }
  /** A hook Panic runs to release voices (an engine's allOff, the jam keyboard's notes). */
  onPanic(id: string, fn: () => void): () => void { this.panics.set(id, fn); return () => { this.panics.delete(id); }; }

  // ---------- state ----------
  get mode(): TransportMode { return this.snap.mode; }
  get(): TransportSnapshot { return this.snap; }
  subscribe(f: () => void): () => void { this.subs.add(f); return () => { this.subs.delete(f); }; }
  private emit(): void { for (const f of [...this.subs]) f(); }

  private ownedRaw(): Set<unknown> {
    const s = new Set<unknown>();
    for (const src of this.sources.values()) { const o = src.owns?.(); if (o) s.add(o); }
    return s;
  }
  private isActive(c: GatedContext): boolean {
    const t = this.lastActive.get(c);
    return t !== undefined && this.env.now() - t < ACTIVE_MS;
  }
  /** Read the levels and recompute the snapshot. Cheap; called on a timer while anything listens, and after each change. */
  refresh(): TransportSnapshot {
    const owned = this.ownedRaw();
    let power = 0;
    const names: string[] = [];
    if (!this.stopped) {
      for (const c of this.ctxs) {
        if (c.state !== 'running') continue;
        const l = c.level();
        if (l > SILENCE) this.lastActive.set(c, this.env.now());
        power += l * l;
        if (!owned.has(c.raw) && this.isActive(c)) names.push('audio');
      }
      for (const s of this.sources.values()) if (s.playing()) names.push(s.label);
      for (const m of this.media) if (!m.paused && !m.ended && !this.viaCtx.has(m)) names.push('media');
    }
    const mode: TransportMode = this.stopped ? 'stopped' : names.length ? 'playing' : 'idle';
    const shown = this.stopped ? this.held.names : names;
    const next: TransportSnapshot = { mode, count: shown.length, names: shown, level: this.stopped ? 0 : Math.min(1, Math.sqrt(power)), volume: this.volume, muted: this.mutedAll };
    const a = this.snap;
    const same = a.volume === next.volume && a.muted === next.muted && a.mode === next.mode && a.count === next.count && a.names.join() === next.names.join() && Math.abs(a.level - next.level) < 0.002;
    if (!same) { this.snap = next; this.emit(); }
    return this.snap;
  }

  // ---------- the controls ----------
  async toggle(): Promise<void> { if (this.stopped) await this.start(); else await this.stop(); }

  private lastPress = -Infinity;
  /** The keyboard's one key: toggles, and a second press within DOUBLE_MS is Panic. */
  async press(): Promise<void> {
    const t = this.env.now();
    const double = t - this.lastPress < DOUBLE_MS;
    this.lastPress = t;
    if (double) { this.lastPress = -Infinity; await this.panic(); } else await this.toggle();
  }

  async stop(): Promise<void> {
    if (this.stopped || this.busy) return;
    this.busy = true;
    try {
      this.refresh();
      const owned = this.ownedRaw();
      this.held = { sources: new Set(), ctxs: new Set(), media: new Set(), names: [...this.snap.names] };
      for (const s of this.sources.values()) if (s.playing()) this.held.sources.add(s.id);
      for (const c of this.ctxs) if (c.state === 'running' && !owned.has(c.raw)) this.held.ctxs.add(c);
      for (const m of this.media) if (!m.paused && !m.ended) this.held.media.add(m);
      this.fadeOut();
      await this.env.wait(FADE_S * 1000 + 15);
      for (const id of this.held.sources) { try { await this.sources.get(id)?.pause(); } catch { /* keep going */ } }
      this.pauseMedia(this.held.media);
      for (const c of this.ctxs) if (c.state === 'running') { try { await c.suspend(); } catch { /* closed */ } }
      this.stopped = true; this.stoppedAt = this.env.now();
    } finally { this.busy = false; }
    this.refresh();
  }

  async start(): Promise<void> {
    if (!this.stopped || this.busy) return;
    this.busy = true; this.ours = true;
    try {
      for (const id of this.held.sources) { try { await this.sources.get(id)?.resume(); } catch { /* keep going */ } }
      for (const c of this.held.ctxs) { try { await c.resume(); } catch { /* closed */ } }
      for (const m of this.held.media) { this.mediaVolume.set(m, m.volume); m.volume = 0; try { await m.play(); } catch { /* blocked */ } }
      this.stopped = false;
      this.riseAll();
      this.fadeMediaUp(this.held.media);
      this.held = { sources: new Set(), ctxs: new Set(), media: new Set(), names: [] };
    } finally { this.busy = false; this.ours = false; }
    this.refresh();
  }

  /** Hard stop: cut the gates at once, release every voice, pause everything, remember nothing. */
  async panic(): Promise<void> {
    this.busy = true;
    try {
      for (const c of this.ctxs) { const g = c.gate.gain, t = c.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(0, t); }
      for (const fn of this.panics.values()) { try { fn(); } catch { /* keep going */ } }
      for (const s of this.sources.values()) { try { await (s.panic ? s.panic() : s.pause()); } catch { /* keep going */ } }
      this.pauseMedia(this.media);
      for (const c of this.ctxs) if (c.state === 'running') { try { await c.suspend(); } catch { /* closed */ } }
      this.stopped = true; this.stoppedAt = this.env.now();
      this.held = { sources: new Set(), ctxs: new Set(), media: new Set(), names: [] };
    } finally { this.busy = false; }
    this.refresh();
  }

  /** Something outside the transport started a sound while stopped (a click on a play button): the stopped state ends. */
  adopt(): void {
    if (!this.stopped || this.ours || this.busy) return;
    if (this.env.now() - this.stoppedAt < 300) return; // our own settling
    this.stopped = false;
    this.held = { sources: new Set(), ctxs: new Set(), media: new Set(), names: [] };
    this.riseAll();
    this.refresh();
  }

  // ---------- volume, mute, solo ----------
  private idOf(o: object, prefix: string): string {
    let id = this.ids.get(o);
    if (!id) { id = `${prefix}:${++this.seq}`; this.ids.set(o, id); }
    return id;
  }
  /** The level a context's master stage should sit at: master volume, master mute, this one's mute and any solo. */
  private target(c: GatedContext): number {
    if (this.mutedAll) return 0;
    const id = this.idOf(c, 'ctx');
    const part = this.soloId !== null ? (this.soloId === id ? 1 : 0) : this.mutedIds.has(id) ? 0 : 1;
    return this.volume * part;
  }
  /** Ramp every context's master stage to where it should be (20 ms: no click). */
  applyLevels(): void {
    for (const c of this.ctxs) this.rampMaster(c);
    this.refresh();
  }
  rampMaster(c: GatedContext): void {
    const g = c.master?.gain; if (!g) return;
    const t = c.currentTime;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(this.target(c), t + 0.02);
  }
  /** A context just registered: put its master stage where the volume says (no ramp, it is not playing yet). */
  private seedMaster(c: GatedContext): void { if (c.master) c.master.gain.value = this.target(c); }
  setVolume(v: number): void { this.volume = Math.max(0, Math.min(1, v)); this.applyLevels(); }
  setMuted(m: boolean): void { this.mutedAll = m; this.applyLevels(); }

  // ---------- the Locate list ----------
  /** Everything making sound now (or held while paused), as rows. */
  locate(): LocateRow[] {
    const rows: LocateRow[] = [];
    const owned = this.ownedRaw();
    const live = (c: GatedContext) => (this.stopped ? this.held.ctxs.has(c) : c.state === 'running' && this.isActive(c));
    for (const src of this.sources.values()) {
      const on = this.stopped ? this.held.sources.has(src.id) : src.playing();
      if (!on) continue;
      const m = src.meta?.() ?? { name: src.label, kind: 'source' };
      const raw = src.owns?.();
      const ctx = raw ? [...this.ctxs].find((c) => c.raw === raw) : undefined;
      const cid = ctx ? this.idOf(ctx, 'ctx') : null;
      rows.push({ ...m, id: `src:${src.id}`, muted: !!cid && this.mutedIds.has(cid), soloed: !!cid && this.soloId === cid, noMeter: !ctx });
    }
    for (const c of this.ctxs) {
      if (owned.has(c.raw) || !live(c)) continue;
      const id = this.idOf(c, 'ctx');
      rows.push({ ...(c.meta ?? { name: 'Audio', kind: 'audio' }), id, muted: this.mutedIds.has(id), soloed: this.soloId === id, noMeter: false });
    }
    for (const m of this.media) {
      if (this.viaCtx.has(m) || m.paused || m.ended) continue;
      rows.push({ ...(m.meta ?? { name: 'Media', kind: 'audio' }), id: this.idOf(m, 'media'), muted: false, soloed: false, noMeter: true });
    }
    return rows;
  }
  /** The live level of a row (RMS, 0..1). */
  levelOf(id: string): number {
    const c = this.ctxFor(id);
    return c && c.state === 'running' ? c.level() : 0;
  }
  private ctxFor(id: string): GatedContext | undefined {
    if (id.startsWith('src:')) { const raw = this.sources.get(id.slice(4))?.owns?.(); return raw ? [...this.ctxs].find((c) => c.raw === raw) : undefined; }
    return [...this.ctxs].find((c) => this.ids.get(c) === id);
  }
  meta(id: string): SoundMeta | null {
    if (id.startsWith('src:')) { const s = this.sources.get(id.slice(4)); return s ? s.meta?.() ?? { name: s.label, kind: 'source' } : null; }
    const c = this.ctxFor(id); if (c) return c.meta ?? null;
    const m = [...this.media].find((x) => this.ids.get(x) === id); return m?.meta ?? null;
  }
  muteRow(id: string): void {
    const c = this.ctxFor(id); if (!c) return;
    const cid = this.idOf(c, 'ctx');
    if (this.mutedIds.has(cid)) this.mutedIds.delete(cid); else this.mutedIds.add(cid);
    this.applyLevels();
  }
  soloRow(id: string): void {
    const c = this.ctxFor(id); if (!c) return;
    const cid = this.idOf(c, 'ctx');
    this.soloId = this.soloId === cid ? null : cid;
    this.applyLevels();
  }
  /** Stop one row on its own: a source ends, a context is suspended after a short fade, a media element is paused. */
  async stopRow(id: string): Promise<void> {
    if (id.startsWith('src:')) { const s = this.sources.get(id.slice(4)); if (s) await (s.end ?? s.panic ?? s.pause).call(s); this.refresh(); return; }
    const c = this.ctxFor(id);
    if (c) {
      const g = c.gate.gain, t = c.currentTime;
      g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + FADE_S);
      await this.env.wait(FADE_S * 1000 + 15);
      try { await c.suspend(); } catch { /* closed */ }
      g.cancelScheduledValues(c.currentTime); g.setValueAtTime(1, c.currentTime);
      this.lastActive.delete(c);
      this.refresh(); return;
    }
    const m = [...this.media].find((x) => this.ids.get(x) === id);
    if (m) { m.pause(); if (m.currentTime !== undefined) m.currentTime = 0; }
    this.refresh();
  }

  // ---------- Stop: end and reset ----------
  /** Fade out, end every source and reset it to the start, release voices, suspend. Nothing is remembered; the gates come
   *  back up (silent: the contexts are asleep), so the next thing anyone plays just plays. */
  async endAll(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (this.stopped) this.stopped = false;
      this.refresh();
      this.held = { sources: new Set(), ctxs: new Set(), media: new Set([...this.media].filter((m) => !m.paused && !m.ended)), names: [] };
      this.fadeOut();
      await this.env.wait(FADE_S * 1000 + 15);
      for (const fn of this.panics.values()) { try { fn(); } catch { /* keep going */ } }
      for (const s of this.sources.values()) { try { await (s.end ?? s.panic ?? s.pause).call(s); } catch { /* keep going */ } }
      for (const m of this.held.media) { m.pause(); if (m.currentTime !== undefined) m.currentTime = 0; }
      this.pauseMedia(this.held.media);
      for (const c of this.ctxs) if (c.state === 'running') { try { await c.suspend(); } catch { /* closed */ } }
      this.held = { sources: new Set(), ctxs: new Set(), media: new Set(), names: [] };
      this.lastActive.clear();
      this.riseAll();
    } finally { this.busy = false; }
    this.refresh();
  }

  // ---------- gates and media ----------
  private fadeOut(): void {
    for (const c of this.ctxs) { const g = c.gate.gain, t = c.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + FADE_S); }
    for (const m of this.held.media) this.mediaVolume.set(m, m.volume);
    const steps = 6;
    for (let i = 1; i <= steps; i++) void this.env.wait((FADE_S * 1000 * i) / steps).then(() => { for (const m of this.held.media) m.volume = (this.mediaVolume.get(m) ?? 1) * (1 - i / steps); });
  }
  private riseAll(): void {
    for (const c of this.ctxs) { const g = c.gate.gain, t = c.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(0, t); g.linearRampToValueAtTime(1, t + RISE_S); }
  }
  private pauseMedia(set: Set<MediaLike>): void {
    for (const m of set) { try { m.pause(); } catch { /* gone */ } const v = this.mediaVolume.get(m); if (v !== undefined) m.volume = v; }
  }
  private fadeMediaUp(set: Set<MediaLike>): void {
    const steps = 4;
    for (let i = 1; i <= steps; i++) void this.env.wait((RISE_S * 1000 * i) / steps).then(() => { for (const m of set) m.volume = (this.mediaVolume.get(m) ?? 1) * (i / steps); });
  }
}
