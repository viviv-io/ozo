// folof's graph as plain data: nodes (a kind and its params), edges (one node's feed into another's input), and the
// output node. Feedback never needs a loop in the graph: a node reads its own last frame (uPrev). So the graph is a
// DAG and renders in one topological pass a frame. Pure: no WebGL here, so the tests and the Playground can use it.
import { defaultParams, nodeDef } from './nodes';
import type { SignalMap } from './signals';

export interface GraphNode {
  id: string;
  kind: string;
  params: Record<string, number>;
  /** Signal mappings onto this node's params (audio, notes, motion lane). */
  maps?: SignalMap[];
  /** Media nodes: words for a text feed. */
  text?: string;
  /** Text feeds: 'serif' draws a period title card (a framed card, lines split on a newline, a period serif);
   *  'caption' draws a caption (title, big line, sub line, split on newlines; {date} and {time} read the clock);
   *  'terminal' draws a shell's lines bottom-left in a monospace face (the director writes them). */
  font?: 'sans' | 'serif' | 'caption' | 'terminal';
  /** Custom shader nodes: the GLSL body. */
  code?: string;
  label?: string;
}

export interface Edge { from: string; to: string; port: number }

export interface Graph {
  v: 1;
  nodes: GraphNode[];
  edges: Edge[];
  out: string;
}

export function makeNode(kind: string, id: string, params: Record<string, number> = {}, extra: Partial<GraphNode> = {}): GraphNode {
  const def = nodeDef(kind);
  if (!def) throw new Error(`folof: unknown node kind "${kind}"`);
  return { id, kind, params: { ...defaultParams(def), ...params }, ...extra };
}

/** Why an edge can't be made, or null when it can. Refuses unknown nodes, ports out of range, self-links and loops. */
export function canConnect(g: Graph, from: string, to: string, port: number): string | null {
  const a = g.nodes.find((n) => n.id === from), b = g.nodes.find((n) => n.id === to);
  if (!a || !b) return 'No such node.';
  if (from === to) return 'A node can\'t feed itself; use a Feedback node, which reads its own last frame.';
  const def = nodeDef(b.kind);
  if (!def || port < 0 || port >= def.inputs.length) return `${def?.name ?? b.kind} has no input ${port + 1}.`;
  if (reaches(g, to, from)) return 'That would make a loop. Use a Feedback node for trails instead.';
  return null;
}

function reaches(g: Graph, start: string, target: string): boolean {
  const seen = new Set<string>(), stack = [start];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of g.edges) if (e.from === id) stack.push(e.to);
  }
  return false;
}

/** Patch a feed into an input (replacing what was there). Returns a new graph, or throws with the reason. */
export function connect(g: Graph, from: string, to: string, port: number): Graph {
  const why = canConnect(g, from, to, port);
  if (why) throw new Error(why);
  return { ...g, edges: [...g.edges.filter((e) => !(e.to === to && e.port === port)), { from, to, port }] };
}

export function disconnect(g: Graph, to: string, port: number): Graph {
  return { ...g, edges: g.edges.filter((e) => !(e.to === to && e.port === port)) };
}

export function removeNode(g: Graph, id: string): Graph {
  if (id === g.out) return g;
  return { ...g, nodes: g.nodes.filter((n) => n.id !== id), edges: g.edges.filter((e) => e.from !== id && e.to !== id) };
}

export function addNode(g: Graph, kind: string, params: Record<string, number> = {}): { graph: Graph; id: string } {
  let i = g.nodes.length + 1, id = `${kind}${i}`;
  while (g.nodes.some((n) => n.id === id)) id = `${kind}${++i}`;
  return { graph: { ...g, nodes: [...g.nodes, makeNode(kind, id, params)] }, id };
}

/** The nodes the output needs, inputs before the nodes that read them. Nodes not feeding the output are skipped. */
export function renderOrder(g: Graph): GraphNode[] {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const out: GraphNode[] = [], done = new Set<string>(), busy = new Set<string>();
  const visit = (id: string) => {
    if (done.has(id) || busy.has(id)) return;
    busy.add(id);
    for (const e of g.edges) if (e.to === id) visit(e.from);
    busy.delete(id);
    done.add(id);
    const n = byId.get(id);
    if (n) out.push(n);
  };
  visit(g.out);
  return out;
}

/** The node feeding each input of a node (null where unpatched). */
export function inputsOf(g: Graph, id: string, count: number): (string | null)[] {
  const r: (string | null)[] = Array.from({ length: count }, () => null);
  for (const e of g.edges) if (e.to === id && e.port < count) r[e.port] = e.from;
  return r;
}

/** Read a graph from JSON (a saved patch); unknown node kinds and broken edges are dropped, params clamped. */
export function parseGraph(input: unknown): Graph {
  const r = (typeof input === 'string' ? safeJson(input) : input) as Partial<Graph> | null;
  const nodes: GraphNode[] = [];
  for (const n of Array.isArray(r?.nodes) ? r!.nodes : []) {
    const def = n && typeof n.kind === 'string' ? nodeDef(n.kind) : undefined;
    if (!def || typeof n.id !== 'string') continue;
    const params = defaultParams(def);
    for (const p of def.params) {
      const v = (n.params as Record<string, unknown> | undefined)?.[p.id];
      if (typeof v === 'number' && Number.isFinite(v)) params[p.id] = Math.min(p.max, Math.max(p.min, v));
    }
    nodes.push({ id: n.id, kind: n.kind, params, maps: Array.isArray(n.maps) ? n.maps : undefined, text: typeof n.text === 'string' ? n.text : undefined, font: n.font === 'serif' || n.font === 'caption' || n.font === 'terminal' || n.font === 'sans' ? n.font : undefined, code: typeof n.code === 'string' ? n.code : undefined, label: typeof n.label === 'string' ? n.label : undefined });
  }
  const ids = new Set(nodes.map((n) => n.id));
  let g: Graph = { v: 1, nodes, edges: [], out: typeof r?.out === 'string' && ids.has(r.out) ? r.out : nodes.find((n) => n.kind === 'output')?.id ?? nodes[0]?.id ?? '' };
  for (const e of Array.isArray(r?.edges) ? r!.edges : []) {
    if (!e || !ids.has(e.from) || !ids.has(e.to) || typeof e.port !== 'number') continue;
    if (!canConnect(g, e.from, e.to, e.port)) g = connect(g, e.from, e.to, e.port);
  }
  return g;
}

function safeJson(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }
