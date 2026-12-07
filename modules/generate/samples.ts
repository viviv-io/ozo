// The sample layer: turns the engine's drum-lane hits into hits from your library (the Generate index), with the synth
// voice as the fallback whenever a buffer is not ready, a lane has no samples, or anything fails. Keeps a seeded pick
// per hit, a small kit per role that changes slowly, a capped buffer store, and reports every hit for the credit log.

import type { DrumVoices } from './flow/engine';
import { mulberry32 } from './flow/lanes';
import type { LaneName } from './flow/types';
import type { Key } from './flow/harmony';
import { canPlay, type IndexRow, type Role } from './genindex';
import { keyFit, type KeyDecision } from './keys';

/** Which index role plays each engine lane. Lanes not listed stay on the synth voice. */
export const LANE_ROLE: Partial<Record<LaneName, Role>> = { kick: 'kick', snare: 'snare', clap: 'clap', hat: 'hat', openHat: 'hat' };

/** Level per lane (before velocity), and the RMS each role is levelled to. Starting points, to be tuned by ear. */
const LEVEL: Partial<Record<LaneName, number>> = { kick: 0.55, snare: 0.4, clap: 0.3, hat: 0.13, openHat: 0.11 };
const TARGET_RMS: Record<Role, number> = { kick: -12, snare: -16, clap: -16, hat: -22, perc: -19 };

export type Loader = (row: IndexRow, ctx: BaseAudioContext) => Promise<AudioBuffer>;

/** Fetch through ozo's /api/audio (Range reads, sandbox only) and decode. */
export const httpLoader: Loader = async (row, ctx) => {
  const res = await fetch(`/api/audio?p=${encodeURIComponent(row.path)}`);
  if (!res.ok) throw new Error(`audio ${res.status} for ${row.path}`);
  return ctx.decodeAudioData(await res.arrayBuffer());
};

type Slot = { state: 'loading' } | { state: 'ready'; buffer: AudioBuffer } | { state: 'failed'; at: number };

/** Decoded buffers, capped (least recently used goes first; pinned ones stay). A failed load retries after a while. */
export class BufferStore {
  private slots = new Map<string, Slot>();
  readonly pinned = new Set<string>();
  loads = 0;
  failures = 0;
  constructor(private loader: Loader, readonly cap = 48, private retryMs = 30_000, private now = () => Date.now()) {}

  get(id: string): AudioBuffer | null {
    const s = this.slots.get(id);
    if (!s || s.state !== 'ready') return null;
    this.slots.delete(id); this.slots.set(id, s); // touch
    return s.buffer;
  }
  state(id: string): Slot['state'] | undefined { return this.slots.get(id)?.state; }
  get size(): number { let n = 0; for (const s of this.slots.values()) if (s.state === 'ready') n += 1; return n; }

  load(row: IndexRow, ctx: BaseAudioContext): Promise<boolean> {
    const s = this.slots.get(row.id);
    if (s?.state === 'ready') return Promise.resolve(true);
    if (s?.state === 'loading') return Promise.resolve(false);
    if (s?.state === 'failed' && this.now() - s.at < this.retryMs) return Promise.resolve(false);
    this.slots.set(row.id, { state: 'loading' });
    this.loads += 1;
    let p: Promise<AudioBuffer>;
    try { p = this.loader(row, ctx); } catch (e) { p = Promise.reject(e); }
    return p.then((buffer) => {
      this.slots.set(row.id, { state: 'ready', buffer });
      this.evict();
      return true;
    }, () => {
      this.failures += 1;
      this.slots.set(row.id, { state: 'failed', at: this.now() });
      return false;
    });
  }

  private evict(): void {
    while (this.size > this.cap) {
      let gone = false;
      for (const [id, s] of this.slots) {
        if (s.state === 'ready' && !this.pinned.has(id)) { this.slots.delete(id); gone = true; break; }
      }
      if (!gone) return;
    }
  }
}

export interface SoundEvent { row: IndexRow; lane: LaneName; time: number; vel: number; first: boolean; key: KeyDecision }

export interface LayerOptions {
  seed?: number;
  loader?: Loader;
  cap?: number;
  /** Hits of a role before one of its kit sounds is swapped for a new pick. */
  swapEvery?: number;
  onSound?: (e: SoundEvent) => void;
  store?: BufferStore;
  /** The song's current key, for the stay-in-key rule. */
  key?: () => Key;
  /** Every left-out pick, with the reason (the play log keeps it). */
  onLeftOut?: (row: IndexRow, d: KeyDecision) => void;
}

/** Two sounds per role (main and alternate); a swap brings a new one in only once it is decoded. */
interface Kit { main: IndexRow | null; alt: IndexRow | null; next: IndexRow | null; hits: number; flip: boolean }

export class SampleLayer implements DrumVoices {
  readonly store: BufferStore;
  private readonly byRole = new Map<Role, IndexRow[]>();
  private readonly kits = new Map<Role, Kit>();
  private readonly rand: () => number;
  private readonly swapEvery: number;
  private readonly onSound?: (e: SoundEvent) => void;
  private readonly songKey: () => Key;
  private readonly onLeftOut?: (row: IndexRow, d: KeyDecision) => void;
  private readonly leftOut = new Set<string>();
  private readonly heard = new Set<string>();
  private ctx: BaseAudioContext | null = null;
  private openHat: GainNode | null = null;
  private kitName = '';
  private prefer: 'dirty' | 'clean' | null = null;
  private hatHz = 11000;
  hits = 0;
  fallbacks = 0;

  constructor(rows: readonly IndexRow[], o: LayerOptions = {}) {
    this.store = o.store ?? new BufferStore(o.loader ?? httpLoader, o.cap ?? 48);
    this.rand = mulberry32((o.seed ?? 11) * 2654435761 % 2 ** 31 + 1);
    this.swapEvery = o.swapEvery ?? 96;
    this.onSound = o.onSound;
    this.songKey = o.key ?? (() => ({ tonic: 11, mode: 'minor' }));
    this.onLeftOut = o.onLeftOut;
    for (const r of rows) {
      if (!canPlay(r)) continue; // the rights gate: excluded and unknown rows never enter the layer
      const list = this.byRole.get(r.role) ?? [];
      list.push(r);
      this.byRole.set(r.role, list);
    }
    const all = [...this.byRole.values()].flat();
    this.kitName = all.length ? all[Math.floor(this.rand() * all.length)].kit : '';
    for (const role of this.byRole.keys()) this.kits.set(role, { main: this.pick(role), alt: this.pick(role), next: null, hits: 0, flip: false });
  }

  /** Roles with at least one playable sound. */
  roles(): Role[] { return [...this.byRole.keys()]; }
  /** Every sound that has sounded this session (credit order). */
  heardIds(): string[] { return [...this.heard]; }

  /** Steering: lean new picks toward dirty or clean hits (null: no lean). Takes effect as the kit swaps sounds. */
  setPrefer(p: 'dirty' | 'clean' | null): void { this.prefer = p; }
  /** Steering: the ceiling of the sampled hats' lowpass (Hz), within the harsh-highs guard. */
  setHatCeiling(hz: number): void { this.hatHz = Math.max(4000, Math.min(12000, hz)); }

  /** A seeded pick for a role, leaning toward the current kit (one kit's sound) and the steering's dirty or clean. */
  private pick(role: Role): IndexRow | null {
    const list = this.byRole.get(role);
    if (!list?.length) return null;
    const same = list.filter((r) => r.kit === this.kitName);
    let from = same.length && this.rand() < 0.7 ? same : list;
    if (this.prefer) {
      const lean = from.filter((r) => Boolean(r.dirty) === (this.prefer === 'dirty'));
      if (lean.length && this.rand() < 0.8) from = lean;
    }
    return from[Math.floor(this.rand() * from.length)];
  }

  /** Start decoding the current kit. Resolves when every load settled (or fails quietly). */
  prime(ctx: BaseAudioContext): Promise<void> {
    this.ctx = ctx;
    const loads: Promise<boolean>[] = [];
    for (const k of this.kits.values()) for (const r of [k.main, k.alt]) if (r) { this.store.pinned.add(r.id); loads.push(this.store.load(r, ctx)); }
    return Promise.all(loads).then(() => undefined);
  }

  trigger(lane: LaneName, time: number, vel: number, ctx: AudioContext, out: AudioNode): boolean {
    const role = LANE_ROLE[lane];
    if (lane === 'hat') this.choke(time);
    if (!role) return false;
    const kit = this.kits.get(role);
    if (!kit) return false;
    if (!this.ctx) void this.prime(ctx);
    this.advance(role, kit, ctx);
    const row = kit.alt && this.rand() < 0.22 ? kit.alt : kit.main;
    // Stay in key: tonal sounds fit the song's key or are transposed; drums are exempt.
    const fit = row ? keyFit(row, this.songKey()) : null;
    if (row && fit && !fit.play) {
      if (!this.leftOut.has(row.id)) { this.leftOut.add(row.id); this.onLeftOut?.(row, fit); }
      this.fallbacks += 1;
      return false;
    }
    const buffer = row ? this.store.get(row.id) : null;
    if (!row || !buffer) {
      if (row) void this.store.load(row, ctx);
      this.fallbacks += 1;
      return false;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    if (fit && fit.semitones) src.playbackRate.value = 2 ** (fit.semitones / 12);
    const gain = ctx.createGain();
    const level = (LEVEL[lane] ?? 0.2) * vel * levelFor(row);
    gain.gain.setValueAtTime(level, time);
    if (role === 'hat' || role === 'perc') {
      // Harsh-highs guard: sampled hats are brighter than the synth's; bright ones get a lower ceiling. Q stays low.
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = (row.high ?? 0) > 0.35 ? Math.min(8500, this.hatHz) : this.hatHz;
      lp.Q.value = 0.5;
      src.connect(lp);
      lp.connect(gain);
    } else {
      src.connect(gain);
    }
    gain.connect(out);
    const dur = Math.min(buffer.duration || row.seconds || 1, lane === 'openHat' ? 1.2 : 2.5);
    if (lane !== 'kick') {
      // A short release at the end so a cut tail never clicks.
      gain.gain.setValueAtTime(level, time + Math.max(0.005, dur - 0.03));
      gain.gain.linearRampToValueAtTime(0, time + dur);
    }
    src.start(time);
    src.stop(time + dur + 0.01);
    if (lane === 'openHat') this.openHat = gain;
    this.hits += 1;
    const first = !this.heard.has(row.id);
    if (first) this.heard.add(row.id);
    this.onSound?.({ row, lane, time, vel, first, key: fit! });
    return true;
  }

  /** A closed hat cuts the open hat short, as on a real kit. */
  private choke(time: number): void {
    const g = this.openHat;
    if (!g) return;
    g.gain.cancelScheduledValues(time);
    g.gain.setTargetAtTime(0, time, 0.01);
    this.openHat = null;
  }

  /** Every `swapEvery` hits, pick a new sound for one slot; it comes in once it is decoded. */
  private advance(role: Role, kit: Kit, ctx: BaseAudioContext): void {
    kit.hits += 1;
    if (kit.next) {
      if (this.store.state(kit.next.id) === 'ready') {
        const out = kit.flip ? kit.alt : kit.main;
        if (out) this.store.pinned.delete(out.id);
        if (kit.flip) kit.alt = kit.next; else kit.main = kit.next;
        this.store.pinned.add(kit.next.id);
        kit.flip = !kit.flip;
        kit.next = null;
      } else if (this.store.state(kit.next.id) === 'failed') {
        kit.next = null;
      }
      return;
    }
    if (kit.hits % this.swapEvery !== 0) return;
    if (this.rand() < 0.15) { const all = [...this.byRole.values()].flat(); this.kitName = all[Math.floor(this.rand() * all.length)].kit; }
    const next = this.pick(role);
    if (!next || next.id === kit.main?.id || next.id === kit.alt?.id) return;
    kit.next = next;
    void this.store.load(next, ctx);
  }
}

/** Level a sound toward its role's RMS, within ±10 dB. */
function levelFor(row: IndexRow): number {
  if (row.rms_db === undefined) return 1;
  const db = Math.max(-10, Math.min(10, TARGET_RMS[row.role] - row.rms_db));
  return 10 ** (db / 20);
}
