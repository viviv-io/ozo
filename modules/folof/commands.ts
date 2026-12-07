// folof's shell language: the commands the director types, you type, and a chat session or a dashboard sends. One
// parser for all three, so anything the director can do, you can do. Pure (no DOM, no WebGL): tests and the server use
// it as it is. Every command is folof's own; nothing here runs on the machine.
//
//   help                              the list below
//   preset <id>                       switch the look (a meld, not a cut, where the page can)
//   palette violet|ecto|rose|steel    finish mirror|satin|holo         morph --shape blocks|hex|pillars|spheres
//   grid [--lines n] [--spread x] [--glow x]       vines [--grow x] [--sway x] [--leaves x] [--width x]
//   camera [--tilt x] [--zoom x] [--angle x] [--drift x]               pump [--by spectrum|wave|kick] [--height x] [--amount x]
//   hue <0..1>    seed <n>    strength <0..1>
//   sudo rave [seconds]    exit       auto on|off (the director)       shell open|close
//   set <param> <value>               any param of the voxel node by its id
//   density <x>                       the voxel field's density (0.05..1)
//   drift on|off · drift voxel-shell=3 prism-drift=1 · drift add|drop <id> [w] · drift hold|vary|meld|wander|min <n>
//                                     the looks evolve on their own (drift.ts); drift follow on|off moves with the music

import { parseDrift, type DriftPatch } from './drift';

export interface Parsed {
  /** Param changes for the voxel node, and over how many seconds to morph to them. */
  set: Record<string, number>;
  morph: number;
  /** Lines the shell prints back. */
  out: string[];
  preset?: string;
  strength?: number;
  auto?: boolean;
  shell?: boolean;
  /** A rave asked for, in seconds (0 ends one). */
  rave?: number;
  /** A change to the drift (the looks evolving on their own). */
  drift?: DriftPatch;
  ok: boolean;
}

const LISTS: Record<string, readonly string[]> = {
  palette: ['violet', 'ecto', 'rose', 'steel'],
  finish: ['mirror', 'satin', 'holo'],
  shape: ['blocks', 'hex', 'pillars', 'spheres'],
  by: ['spectrum', 'wave', 'kick'],
};
const FLAGS: Record<string, Record<string, string>> = {
  grid: { lines: 'gridLines', spread: 'spread', glow: 'glow', reach: 'reach' },
  vines: { grow: 'vine', sway: 'sway', leaves: 'leaves', width: 'vineWidth', speed: 'growth' },
  camera: { tilt: 'tilt', zoom: 'zoom', angle: 'angle', drift: 'drift' },
  pump: { height: 'pumpHeight', amount: 'pump', by: 'pumpBy' },
};

export const HELP = [
  'preset <id> · palette violet|ecto|rose|steel · finish mirror|satin|holo',
  'morph --shape blocks|hex|pillars|spheres · grid --lines n --spread x',
  'vines --grow x --sway x · camera --tilt x --zoom x · pump --by wave',
  'hue x · seed n · density x · strength x · sudo rave · exit · auto on|off · shell close',
  'drift on|off · drift voxel-shell=3 prism-drift=1 · drift hold 90 · drift wander 0.5',
];

const fail = (msg: string): Parsed => ({ set: {}, morph: 0, out: [msg], ok: false });
const num = (s: string | undefined) => (s !== undefined && s !== '' && Number.isFinite(Number(s)) ? Number(s) : null);

/** Read --flag value pairs. */
function flags(words: string[]): Record<string, string> {
  const o: Record<string, string> = {};
  for (let i = 0; i < words.length; i++) if (words[i]!.startsWith('--')) { o[words[i]!.slice(2)] = words[i + 1] ?? ''; i++; }
  return o;
}

/** Parse one line. `params` (the voxel node's param ids) lets `set` and the flags refuse what isn't there. */
export function parseCommand(line: string, params: ReadonlySet<string> = new Set()): Parsed {
  const words = line.trim().replace(/^ozo@folof:~\$\s*/, '').split(/\s+/).filter(Boolean);
  const [head = '', ...rest] = words;
  const has = (p: string) => params.size === 0 || params.has(p);
  switch (head) {
    case '': return fail('');
    case 'help': return { set: {}, morph: 0, out: HELP, ok: true };
    case 'preset': return rest[0] ? { set: {}, morph: 0, out: [`switching to ${rest[0]} ...`], preset: rest[0], ok: true } : fail('preset: which one?');
    case 'palette': case 'finish': {
      const i = LISTS[head]!.indexOf(rest[0] ?? '');
      return i < 0 ? fail(`${head}: one of ${LISTS[head]!.join(', ')}`) : { set: { [head]: i }, morph: 0.01, out: [`${head} -> ${rest[0]} ok`], ok: true };
    }
    case 'morph': {
      const f = flags(rest), i = LISTS.shape!.indexOf(f.shape ?? rest[0] ?? '');
      return i < 0 ? fail(`morph: --shape ${LISTS.shape!.join('|')}`) : { set: { shape: i }, morph: 0.01, out: [`rebuilding city as ${LISTS.shape![i]} ...`, 'ok'], ok: true };
    }
    case 'grid': case 'vines': case 'camera': case 'pump': {
      const f = flags(rest), set: Record<string, number> = {};
      for (const [k, v] of Object.entries(f)) {
        const p = FLAGS[head]![k];
        if (!p || !has(p)) return fail(`${head}: no --${k} (try ${Object.keys(FLAGS[head]!).map((x) => `--${x}`).join(' ')})`);
        const n = k === 'by' ? LISTS.by!.indexOf(v) : num(v);
        if (n === null || n < 0 && k === 'by') return fail(`${head} --${k}: ${k === 'by' ? LISTS.by!.join('|') : 'a number'}`);
        set[p] = n;
      }
      if (!Object.keys(set).length) return fail(`${head}: add a flag, like ${Object.keys(FLAGS[head]!).map((x) => `--${x}`)[0]} 1`);
      return { set, morph: head === 'camera' ? 3 : 1.2, out: [`${head} ${Object.entries(f).map(([k, v]) => `${k}=${v}`).join(' ')} ok`], ok: true };
    }
    case 'hue': case 'seed': {
      const n = num(rest[0]); return n === null ? fail(`${head}: a number`) : { set: { [head]: n }, morph: head === 'hue' ? 2 : 0.01, out: [`${head} ${n}`], ok: true };
    }
    case 'strength': { const n = num(rest[0]); return n === null ? fail('strength: 0 to 1') : { set: {}, morph: 0, out: [`strength ${n}`], strength: Math.min(1, Math.max(0, n)), ok: true }; }
    case 'sudo': {
      if (rest[0] !== 'rave') return fail(`sudo: ${rest.join(' ') || '?'}: not in the sudoers file. This incident will be reported.`);
      const s = num(rest[1]) ?? 12;
      return { set: { rave: 1, pump: 1 }, morph: 1.5, out: ['[sudo] password for ozo: ********', 'access granted', '>>> RAVE MODE ENGAGED <<<'], rave: s, ok: true };
    }
    case 'exit': return { set: { rave: 0, pump: 0.55 }, morph: 3, out: ['rave mode off'], rave: 0, ok: true };
    case 'auto': return rest[0] === 'on' || rest[0] === 'off' ? { set: {}, morph: 0, out: [`director ${rest[0]}`], auto: rest[0] === 'on', ok: true } : fail('auto: on or off');
    case 'shell': return rest[0] === 'open' || rest[0] === 'close' ? { set: {}, morph: 0, out: [`shell ${rest[0]}`], shell: rest[0] === 'open', ok: true } : fail('shell: open or close');
    case 'density': {
      const n = num(rest[0]); return n === null || !has('density') ? fail('density: 0.05 to 1') : { set: { density: Math.min(1, Math.max(0.05, n)) }, morph: 2, out: [`density ${n}`], ok: true };
    }
    case 'drift': {
      const d = parseDrift(rest);
      return 'error' in d ? fail(d.error) : { set: {}, morph: 0, out: [d.out], drift: d.patch, ok: true };
    }
    case 'set': {
      const n = num(rest[1]);
      if (!rest[0] || n === null) return fail('set <param> <value>');
      return has(rest[0]) ? { set: { [rest[0]]: n }, morph: 1, out: [`${rest[0]} = ${n}`], ok: true } : fail(`set: no param ${rest[0]}`);
    }
    default: return fail(`${head}: command not found (type help)`);
  }
}
