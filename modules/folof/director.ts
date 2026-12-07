// folof's terminal director: a hacker shell that types commands, and the commands really steer the shader. Every few
// seconds it types one (`palette rose`, `grid --lines 2 --spread 0.9`, `pump --by wave`, `vines --sway 1.6`), prints
// a line or two of output, and morphs the voxel node's params to match. Now and then it types `sudo rave`: the rave
// param rises (colour sweeps, the camera sways, every column pumps, the grid blazes) for a while, then `exit` brings it
// down. The script comes from a seeded generator, so it is the same for a given seed and time: offline renders are
// frame-exact. The lines go to a text feed (font 'terminal') that a caption node lays over the picture.
//
// Comfort: under Reduce Motion the director stops typing and never raves (the picture is a still frame anyway). Rave
// colour changes are sweeps, never flashes; the runner's flash guard still covers every hit.
//
// The commands are folof's own; no shell, no network: nothing typed here runs anywhere but in this picture.
import type { Graph } from './graph';
import { parseCommand } from './commands';
import type { DriftPatch } from './drift';

export interface Command {
  /** What is typed after the prompt. */
  cmd: string;
  /** Lines it prints. */
  out: string[];
  /** Params to morph to (on the voxel node), and over how many seconds. */
  set: Record<string, number>;
  morph: number;
  /** A rave: how long it runs (seconds) before the director types exit. */
  rave?: number;
}

export interface Typed { lines: string[]; params: Record<string, number> | null; morph: number }

const PROMPT = 'ozo@folof:~$ ';
const CPS = 24; // characters a second, typed
const GAP = 3.2; // seconds between commands

/** A small seeded random number generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const PALETTES = ['violet', 'ecto', 'rose', 'steel'];
const FINISHES = ['mirror', 'satin', 'holo'];
const PUMPS = ['spectrum', 'wave', 'kick'];
const SHAPES = ['blocks', 'hex', 'pillars', 'spheres'];
const hex = (r: () => number, n = 4) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(r() * 16)]).join('');
const pick = <T,>(r: () => number, a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
const round = (v: number, d = 2) => Number(v.toFixed(d));

/** One command, drawn from the library by the generator. */
export function nextCommand(r: () => number, raveOk: boolean): Command {
  const roll = r();
  if (raveOk && roll < 0.1) {
    return { cmd: 'sudo rave', out: ['[sudo] password for ozo: ********', 'access granted', '>>> RAVE MODE ENGAGED <<<'], set: { rave: 1, pump: 1 }, morph: 1.5, rave: 10 + Math.floor(r() * 6) };
  }
  const k = Math.floor(r() * 11);
  switch (k) {
    case 0: { const i = Math.floor(r() * 4); return { cmd: `palette ${PALETTES[i]}`, out: [`palette -> ${PALETTES[i]} ok`], set: { palette: i }, morph: 0.01 }; }
    case 1: { const i = Math.floor(r() * 3); return { cmd: `finish ${FINISHES[i]}`, out: [`chrome finish -> ${FINISHES[i]}`], set: { finish: i }, morph: 0.01 }; }
    case 2: { const l = 1 + Math.floor(r() * 3), s = round(0.3 + r() * 0.7); return { cmd: `grid --lines ${l} --spread ${s}`, out: [`grid ${l}x${l} per block, spread ${s}`], set: { gridLines: l, spread: s, glow: round(0.7 + r() * 0.9) }, morph: 1.5 }; }
    case 3: { const g = round(0.5 + r() * 0.5), w = round(0.3 + r() * 1.5); return { cmd: `vines --grow ${g} --sway ${w}`, out: [`vines.grow ${g}  vines.sway ${w}`], set: { vine: g, sway: w, leaves: round(0.4 + r() * 0.6) }, morph: 3 }; }
    case 4: { const t = round(0.42 + r() * 0.5), z = round(5 + r() * 7, 1); return { cmd: `camera --tilt ${t} --zoom ${z}`, out: ['camera moving'], set: { tilt: t, zoom: z }, morph: 4 }; }
    case 5: { const a = round(r() * 6.28); return { cmd: `camera --angle ${a}`, out: ['rotating view'], set: { angle: a }, morph: 4 }; }
    case 6: { const i = Math.floor(r() * 3), h = round(1 + r() * 2.2, 1); return { cmd: `pump --by ${PUMPS[i]} --height ${h}`, out: [`columns pump with ${PUMPS[i]}`], set: { pumpBy: i, pumpHeight: h, pump: round(0.5 + r() * 0.5) }, morph: 1 }; }
    case 8: case 9: { const i = Math.floor(r() * 4); return { cmd: `morph --shape ${SHAPES[i]}`, out: [`rebuilding city as ${SHAPES[i]} ...`, 'ok'], set: { shape: i }, morph: 0.01 }; }
    case 7: { const h = round(r()); return { cmd: `hue ${h}`, out: [`hue shift ${h}`], set: { hue: h }, morph: 3 }; }
    default: {
      const flavour = [
        [`ping bus.master`, `64 bytes from bus.master: seq=${Math.floor(r() * 99)} time=${(r() * 3).toFixed(2)} ms`],
        [`tail -f /dev/spectrum`, `bands 32  peak ${(r() * 100).toFixed(1)}%  ${hex(r)}`],
        [`scan --blocks`, `${Math.floor(1000 + r() * 8000)} blocks indexed, 0 errors`],
        [`uplink --vines`, `handshake ${hex(r)}:${hex(r)} ok`],
        [`decrypt sector 0x${hex(r, 2)}`, `${hex(r, 8)} ... done`],
      ] as const;
      const [cmd, out] = pick(r, flavour);
      return { cmd, out: [out], set: {}, morph: 0 };
    }
  }
}

/** The whole script up to time t: lines on screen (newest last, the one being typed with a cursor) and the params of
 *  the last command that finished typing (with its morph time), or null if none finished since `since`. */
export function scriptAt(t: number, seed: number, opts: { since?: number; rows?: number; raveOk?: boolean } = {}): Typed {
  const r = rng(seed * 7919 + 13);
  const rows = opts.rows ?? 9;
  const lines: string[] = [`ozo folof shell  ·  seed ${seed}`, ''];
  let at = 0.6, params: Record<string, number> | null = null, morph = 0;
  const since = opts.since ?? -1;
  while (at <= t) {
    const c = nextCommand(r, opts.raveOk ?? true);
    const typeEnd = at + c.cmd.length / CPS;
    if (t < typeEnd) {
      lines.push(PROMPT + c.cmd.slice(0, Math.floor((t - at) * CPS)) + '▌');
      return { lines: lines.slice(-rows), params, morph };
    }
    lines.push(PROMPT + c.cmd, ...c.out);
    if (typeEnd > since && Object.keys(c.set).length) { params = { ...(params ?? {}), ...c.set }; morph = c.morph; }
    at = typeEnd + GAP;
    if (c.rave) {
      // the rave runs, then exit types itself
      const exitAt = typeEnd + c.rave;
      if (t < exitAt) { lines.push(PROMPT + (Math.floor(t * 2) % 2 ? '▌' : '')); return { lines: lines.slice(-rows), params, morph }; }
      const exitEnd = exitAt + 4 / CPS;
      if (t < exitEnd) { lines.push(PROMPT + 'exit'.slice(0, Math.floor((t - exitAt) * CPS)) + '▌'); return { lines: lines.slice(-rows), params, morph }; }
      lines.push(PROMPT + 'exit', 'rave mode off');
      if (exitEnd > since) { params = { ...(params ?? {}), rave: 0, pump: 0.55 }; morph = 3; }
      at = exitEnd + GAP;
    }
  }
  lines.push(PROMPT + (Math.floor(t * 2) % 2 ? '▌' : ''));
  return { lines: lines.slice(-rows), params, morph };
}

/** What a command asked of the host that the director can't do itself (switch preset, set strength). */
export interface HostAsk { preset?: string; strength?: number; drift?: DriftPatch }

/** The director on a running graph: writes the terminal lines into the text feed and morphs the voxel node. It types
 *  its own script (auto) and runs commands typed by the user or sent from a remote; a typed command pauses the script
 *  for `hold` seconds so the user's lines stay on screen. */
export class Director {
  private last = -1;
  private textKey = '';
  private log: string[] = [];
  private userAt = -Infinity;
  private raveUntil = Infinity;
  private pending: { line: string; from: 'you' | 'remote' }[] = [];
  auto = true;
  shellOpen = true;
  readonly history: string[] = [];
  /** Called when a command asks the host for something (switch preset, set strength). */
  onAsk: ((a: HostAsk) => void) | null = null;
  constructor(private seed = 7, private hold = 25) {}

  /** The lines typed and run by hand or by a remote (newest last), for a shell panel. */
  get lines(): readonly string[] { return this.log; }

  /** Queue a line to run on the next frame (from the keyboard, a remote or a chat session). */
  run(line: string, from: 'you' | 'remote' = 'you'): void { this.pending.push({ line: line.slice(0, 200), from }); }

  /** Call once a frame, before rendering. `morphTo` is the runner's. Returns true when the lines changed. */
  step(t: number, graph: Graph, morphTo: (snap: Record<string, number>, seconds: number, now: number) => void, reduce: boolean): boolean {
    const field = graph.nodes.find((n) => n.kind === 'voxel');
    const term = graph.nodes.find((n) => n.font === 'terminal');
    const win = graph.nodes.find((n) => n.kind === 'window');
    const params = new Set(field ? Object.keys(field.params) : []);
    const apply = (set: Record<string, number>, seconds: number) => {
      if (!field) return;
      const snap: Record<string, number> = {};
      for (const [k, v] of Object.entries(set)) if (k in field.params) snap[`${field.id}.${k}`] = v;
      if (Object.keys(snap).length) morphTo(snap, Math.max(0.01, seconds), t);
    };
    // typed and remote commands first: they always run, even under Reduce Motion (they are the user's own)
    for (const { line, from } of this.pending.splice(0)) {
      const p = parseCommand(line, params);
      this.history.push(line);
      this.log.push(`${from === 'remote' ? 'remote' : 'ozo'}@folof:~$ ${line}`, ...p.out.filter(Boolean));
      if (p.rave !== undefined && reduce && p.rave > 0) { this.log.push('rave held: Reduce Motion is on'); continue; }
      if (Object.keys(p.set).length) apply(p.set, p.morph);
      if (p.rave !== undefined) this.raveUntil = p.rave > 0 ? t + p.rave : Infinity;
      if (p.auto !== undefined) this.auto = p.auto;
      if (p.shell !== undefined) this.shellOpen = p.shell;
      if (p.preset || p.strength !== undefined || p.drift) this.onAsk?.({ preset: p.preset, strength: p.strength, drift: p.drift });
      this.userAt = t;
    }
    if (t > this.raveUntil) { this.raveUntil = Infinity; this.log.push('ozo@folof:~$ exit', 'rave mode off'); apply({ rave: 0, pump: 0.55 }, 3); this.userAt = t; }
    if (this.log.length > 60) this.log.splice(0, this.log.length - 60);
    if (win && 'open' in win.params) {
      const want = this.shellOpen ? 1 : 0;
      if (Math.abs(win.params.open! - want) > 0.001) win.params.open = win.params.open! + (want - win.params.open!) * Math.min(1, 0.15);
    }
    const userTime = t - this.userAt < this.hold || !this.auto;
    let lines: string[];
    if (userTime || reduce) {
      lines = [...this.log.slice(-8), `ozo@folof:~$ ${Math.floor(t * 2) % 2 ? '▌' : ''}`];
    } else {
      const s = scriptAt(t, this.seed, { since: this.last });
      if (s.params) apply(s.params, s.morph);
      lines = s.lines;
    }
    this.last = t;
    const text = lines.join('\n');
    if (term && text !== this.textKey) { term.text = text; this.textKey = text; return true; }
    return false;
  }
}
