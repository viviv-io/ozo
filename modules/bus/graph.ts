// The routing graph as plain data: channels, buses, their outs, sends, inserts and sidechain keys. No Web Audio here,
// so the rules (no cycles, what may feed what) and the saved JSON are tested in `bun test`. The router (router.ts)
// realises this graph on real nodes, and the Mixer page edits it.
//
// Edges come in three types, and every one counts for the cycle check (Web Audio mutes a loop without a delay in it):
//   out   a node's main output into a bus (one per node, or none)
//   send  a pre- or post-fader copy into an aux or group bus (any number)
//   key   a node's signal as the sidechain key of another node's insert (ducking, compression, the mood stage)
import { clamp, FLOOR_DB } from './laws';

export type NodeKind = 'channel' | 'group' | 'aux' | 'master';
/** Where a channel's sound comes from (for labels and the matrix's grouping; the router doesn't care). */
export type SourceKind = 'engine' | 'layer' | 'generate' | 'sampler' | 'input' | 'playground' | 'player' | 'stems' | 'other';
export type EdgeType = 'out' | 'send' | 'key';

export interface Send { to: string; db: number; pre: boolean; on: boolean }
export interface InsertSlot { id: string; type: string; on: boolean; state?: unknown }
/** A sidechain: `key`'s post-fader signal drives the insert `insert` on this node. */
export interface KeyIn { insert: string; key: string }

export interface RouteNode {
  id: string;
  kind: NodeKind;
  name: string;
  source?: SourceKind;
  /** Fader in dB (FLOOR_DB or less is -inf). */
  db: number;
  /** -1 left .. 1 right. */
  pan: number;
  mute: boolean;
  solo: boolean;
  /** Main output: a bus id, or null (master always null; a bus with only a device output too). */
  out: string | null;
  sends: Send[];
  inserts: InsertSlot[];
  keys: KeyIn[];
  /** Buses and master: an output device (setSinkId id) this bus also plays to; null = none (master: the default). */
  device?: string | null;
  deviceLabel?: string;
}

export const MASTER = 'master';
export const GRAPH_VERSION = 1;

export interface GraphJson { version: number; nodes: RouteNode[] }

export type Verdict = { ok: true } | { ok: false; reason: string };
const no = (reason: string): Verdict => ({ ok: false, reason });
const OK: Verdict = { ok: true };

export const isBus = (n: RouteNode | undefined): boolean => !!n && n.kind !== 'channel';

export function makeNode(id: string, kind: NodeKind, name: string, extra: Partial<RouteNode> = {}): RouteNode {
  return { id, kind, name, db: 0, pan: 0, mute: false, solo: false, out: kind === 'master' ? null : MASTER, sends: [], inserts: [], keys: [], ...(kind === 'channel' ? {} : { device: null }), ...extra };
}

/** A fresh graph: master, the two default returns (reverb and delay, the BBD delay hosted on the delay when the FX
 *  rack has it), and the stream, monitor and cue buses with no device yet. */
export function defaultGraph(): RouteGraph {
  const g = new RouteGraph();
  g.add(makeNode(MASTER, 'master', 'Master'));
  g.add(makeNode('bus:reverb', 'aux', 'Reverb', { inserts: [{ id: 'i1', type: 'reverb', on: true }] }));
  g.add(makeNode('bus:delay', 'aux', 'Delay', { inserts: [{ id: 'i1', type: 'delay', on: true }] }));
  g.add(makeNode('bus:stream', 'group', 'Stream', { out: null, device: null }));
  g.add(makeNode('bus:monitor', 'group', 'Monitor', { out: null, device: null }));
  g.add(makeNode('bus:cue', 'group', 'Cue', { out: null, device: null }));
  g.send(MASTER, 'bus:stream', { db: 0, pre: false, on: true });
  g.send(MASTER, 'bus:monitor', { db: 0, pre: false, on: false });
  return g;
}

export class RouteGraph {
  private map = new Map<string, RouteNode>();

  get nodes(): RouteNode[] { return [...this.map.values()]; }
  get channels(): RouteNode[] { return this.nodes.filter((n) => n.kind === 'channel'); }
  get buses(): RouteNode[] { return this.nodes.filter((n) => n.kind !== 'channel'); }
  get(id: string): RouteNode | undefined { return this.map.get(id); }
  has(id: string): boolean { return this.map.has(id); }

  add(n: RouteNode): RouteNode {
    if (this.map.has(n.id)) throw new Error(`${n.id}: already in the graph`);
    if (n.kind === 'master' && this.nodes.some((x) => x.kind === 'master')) throw new Error('only one master');
    if (n.kind === 'master') n.out = null;
    if (n.out && !this.canRoute(n.id, n.out, 'out', n).ok) n.out = this.has(MASTER) ? MASTER : null;
    this.map.set(n.id, n);
    return n;
  }

  /** Add or find a channel (sources call this on mount; a channel survives a remount with its settings). */
  ensureChannel(id: string, name: string, source: SourceKind = 'other'): RouteNode {
    const had = this.map.get(id);
    if (had) { if (had.kind !== 'channel') throw new Error(`${id} is a ${had.kind}, not a channel`); return had; }
    return this.add(makeNode(id, 'channel', name, { source, out: this.has(MASTER) ? MASTER : null }));
  }

  remove(id: string): void {
    if (id === MASTER) throw new Error('the master stays');
    this.map.delete(id);
    for (const n of this.map.values()) {
      if (n.out === id) n.out = n.kind === 'master' ? null : this.has(MASTER) ? MASTER : null;
      n.sends = n.sends.filter((s) => s.to !== id);
      n.keys = n.keys.filter((k) => k.key !== id);
    }
  }

  /** Everything a node feeds (by out, sends and keys), directly. */
  edges(id: string): { to: string; type: EdgeType }[] {
    const n = this.map.get(id);
    if (!n) return [];
    const out: { to: string; type: EdgeType }[] = [];
    if (n.out) out.push({ to: n.out, type: 'out' });
    for (const s of n.sends) out.push({ to: s.to, type: 'send' });
    for (const m of this.map.values()) for (const k of m.keys) if (k.key === id) out.push({ to: m.id, type: 'key' });
    return out;
  }

  /** Every node downstream of `id` (not including it). */
  downstream(id: string): string[] {
    const seen = new Set<string>();
    const stack = [id];
    while (stack.length) {
      for (const e of this.edges(stack.pop()!)) if (!seen.has(e.to)) { seen.add(e.to); stack.push(e.to); }
    }
    seen.delete(id);
    return [...seen];
  }

  /** May `from` feed `to` by this edge type? The reason is shown to people when not. `self` lets add() check a node
   *  that isn't in the map yet. */
  canRoute(from: string, to: string, type: EdgeType = 'out', self?: RouteNode): Verdict {
    const a = self && self.id === from ? self : this.map.get(from);
    const b = this.map.get(to);
    if (!a) return no(`no ${from}`);
    if (!b) return no(`no ${to}`);
    if (from === to) return no('a node can’t feed itself');
    if (type !== 'key') {
      if (b.kind === 'channel') return no(`${b.name} is a channel; only buses take audio in`);
      if (a.kind === 'master' && type === 'out') return no('the master’s output is the device');
      if (type === 'send' && b.kind === 'master') return no('send to a bus; the master takes outputs');
    }
    // A cycle: `to` already reaches `from`.
    if (to === from || this.reaches(to, from)) return no(`${b.name} already feeds ${a.name}: that would make a loop`);
    return OK;
  }

  private reaches(from: string, target: string): boolean {
    const seen = new Set<string>([from]);
    const stack = [from];
    while (stack.length) {
      for (const e of this.edges(stack.pop()!)) {
        if (e.to === target) return true;
        if (!seen.has(e.to)) { seen.add(e.to); stack.push(e.to); }
      }
    }
    return false;
  }

  private must(id: string): RouteNode {
    const n = this.map.get(id);
    if (!n) throw new Error(`no ${id}`);
    return n;
  }

  /** Point a node's main output at a bus (or null to leave it unrouted). Throws with the reason when refused. */
  route(id: string, to: string | null): void {
    const n = this.must(id);
    if (to === null) { n.out = null; return; }
    if (n.out === to) return;
    const prev = n.out;
    n.out = null; // its old out can't count towards a loop with the new one
    const v = this.canRoute(id, to, 'out');
    if (!v.ok) { n.out = prev; throw new RouteError(v.reason); }
    n.out = to;
  }

  /** Add or change a send. */
  send(id: string, to: string, patch: Partial<Omit<Send, 'to'>> = {}): Send {
    const n = this.must(id);
    let s = n.sends.find((x) => x.to === to);
    if (!s) {
      const v = this.canRoute(id, to, 'send');
      if (!v.ok) throw new RouteError(v.reason);
      s = { to, db: -12, pre: false, on: true };
      n.sends.push(s);
    }
    Object.assign(s, patch);
    s.db = clamp(s.db, FLOOR_DB, 6);
    return s;
  }
  unsend(id: string, to: string): void { const n = this.must(id); n.sends = n.sends.filter((s) => s.to !== to); }

  /** Key an insert on `id` from `key`'s signal. */
  keyIn(id: string, insert: string, key: string): void {
    const n = this.must(id);
    if (!n.inserts.some((i) => i.id === insert)) throw new RouteError(`${n.name} has no insert ${insert}`);
    const v = this.canRoute(key, id, 'key');
    if (!v.ok) throw new RouteError(v.reason);
    n.keys = n.keys.filter((k) => k.insert !== insert);
    n.keys.push({ insert, key });
  }
  unkey(id: string, insert: string): void { const n = this.must(id); n.keys = n.keys.filter((k) => k.insert !== insert); }

  set(id: string, patch: Partial<Pick<RouteNode, 'db' | 'pan' | 'mute' | 'solo' | 'name' | 'device' | 'deviceLabel'>>): RouteNode {
    const n = this.must(id);
    Object.assign(n, patch);
    n.db = clamp(n.db, FLOOR_DB, 12);
    n.pan = clamp(n.pan, -1, 1);
    return n;
  }

  addInsert(id: string, type: string, state?: unknown, at?: number): InsertSlot {
    const n = this.must(id);
    let k = n.inserts.length + 1;
    while (n.inserts.some((i) => i.id === `i${k}`)) k++;
    const slot: InsertSlot = { id: `i${k}`, type, on: true, ...(state === undefined ? {} : { state }) };
    n.inserts.splice(at ?? n.inserts.length, 0, slot);
    return slot;
  }
  removeInsert(id: string, slot: string): void {
    const n = this.must(id);
    n.inserts = n.inserts.filter((i) => i.id !== slot);
    n.keys = n.keys.filter((k) => k.insert !== slot);
  }

  /** Nodes in an order where everything comes before what it feeds (the router builds in this order). */
  order(): string[] {
    const out: string[] = [];
    const state = new Map<string, 1 | 2>();
    const visit = (id: string) => {
      if (state.get(id) === 2) return;
      if (state.get(id) === 1) throw new RouteError(`loop through ${id}`);
      state.set(id, 1);
      for (const e of this.edges(id)) visit(e.to);
      state.set(id, 2);
      out.push(id);
    };
    for (const id of this.map.keys()) visit(id);
    return out.reverse();
  }

  toJSON(): GraphJson { return { version: GRAPH_VERSION, nodes: structuredClone(this.nodes) }; }
  clone(): RouteGraph { return parseGraph(this.toJSON()); }
}

export class RouteError extends Error {}

const KINDS: readonly NodeKind[] = ['channel', 'group', 'aux', 'master'];
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/**
 * Read saved JSON (this machine's routing, or a project's or patch's `routing`). Unknown fields are dropped, bad values
 * fall back to defaults, and edges that point nowhere or would make a loop are left out, so a hand-edited or older file
 * always loads. Version 0 (no `version`, written before 6 Dec 2026's first cut) used `gain` (linear): migrated.
 */
export function parseGraph(raw: unknown): RouteGraph {
  const g = new RouteGraph();
  const j = (raw ?? {}) as { version?: number; nodes?: unknown[] };
  if (typeof j.version === 'number' && j.version > GRAPH_VERSION) throw new RouteError(`routing saved by a newer ozo (version ${j.version})`);
  const list = Array.isArray(j.nodes) ? j.nodes : [];
  const pending: { n: RouteNode; out: string | null; sends: Send[]; keys: KeyIn[] }[] = [];
  for (const r of list) {
    const o = (r ?? {}) as Record<string, unknown>;
    if (typeof o.id !== 'string' || !KINDS.includes(o.kind as NodeKind)) continue;
    if (g.has(o.id)) continue;
    const db = 'db' in o ? num(o.db, 0) : 'gain' in o ? (num(o.gain, 1) > 0 ? 20 * Math.log10(num(o.gain, 1)) : FLOOR_DB) : 0;
    const n = makeNode(o.id, o.kind as NodeKind, typeof o.name === 'string' ? o.name : o.id, {
      ...(typeof o.source === 'string' ? { source: o.source as SourceKind } : {}),
      db: clamp(db, FLOOR_DB, 12), pan: clamp(num(o.pan, 0), -1, 1), mute: o.mute === true, solo: o.solo === true,
      out: null,
      inserts: Array.isArray(o.inserts) ? (o.inserts as InsertSlot[]).filter((i) => i && typeof i.id === 'string' && typeof i.type === 'string').map((i) => ({ id: i.id, type: i.type, on: i.on !== false, ...(i.state === undefined ? {} : { state: i.state }) })) : [],
      ...(o.kind !== 'channel' ? { device: typeof o.device === 'string' ? o.device : null } : {}),
      ...(typeof o.deviceLabel === 'string' ? { deviceLabel: o.deviceLabel } : {}),
    });
    if (n.kind === 'master' && g.nodes.some((x) => x.kind === 'master')) continue;
    g.add(n);
    pending.push({
      n,
      out: typeof o.out === 'string' ? o.out : null,
      sends: Array.isArray(o.sends) ? (o.sends as Send[]).filter((s) => s && typeof s.to === 'string') : [],
      keys: Array.isArray(o.keys) ? (o.keys as KeyIn[]).filter((k) => k && typeof k.key === 'string' && typeof k.insert === 'string') : [],
    });
  }
  for (const p of pending) if (p.out && p.n.kind !== 'master') { try { g.route(p.n.id, p.out); } catch { /* dropped: dangling or a loop */ } }
  for (const p of pending) for (const s of p.sends) { try { g.send(p.n.id, s.to, { db: num(s.db, -12), pre: s.pre === true, on: s.on !== false }); } catch { /* dropped */ } }
  for (const p of pending) for (const k of p.keys) { try { g.keyIn(p.n.id, k.insert, k.key); } catch { /* dropped */ } }
  if (!g.has(MASTER)) g.add(makeNode(MASTER, 'master', 'Master'));
  return g;
}

export const serialiseGraph = (g: RouteGraph): string => JSON.stringify(g.toJSON());
