// Command center: the project's cheat sheet of commands (grouped by what you're doing) and what needs you right now.
// The cheat sheet is the project's own file (default Docs/command-center.json; settings `commandCenter` may move it).
// ozo names no command itself: it reads the file, renders the markdown twin from it, and works out "Needs you now"
// from the files the file points at (a watcher's pid file, a set status table, a catalog, the latest session summary)
// and from loopback ports. Every location is the project's or derived at run time.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { connect } from 'node:net';
import { parse as parseTier, type Tier } from '../runs-on';
import { openItems } from '../progress';

export type Change = 'read' | 'files' | 'live' | 'server';
export interface Item {
  id: string; title: string; what: string; cmd: string; changes: Change;
  runs_on?: string; url?: string; needs?: string;
  tool?: { name: string; args: Record<string, string> };
  check?: { cmd: string; level: 'help' | 'run' | 'exists' };
  verified?: string;
}
export interface Group { id: string; title: string; line: string; items: Item[] }
export interface Service { id: string; name: string; port: number; start: string; runs_on?: string }
export interface NeedsCfg {
  watchers?: { id: string; title: string; detail: string; pidfile: string; fix: string }[];
  sets?: { file: string; skip?: string[]; collect?: string; missing?: string; demo?: string; refresh?: string };
  catalogs?: { id: string; title: string; file: string; column: string; value: string; label: string; name?: string; kind?: string; fix: string; also?: string[] }[];
  session?: { dir: string };
  services?: Service[];
}
export interface Sheet { about?: string; python?: string; groups: Group[]; needs?: NeedsCfg }

export const DEFAULT_FILE = 'Docs/command-center.json';
export const CHANGE_LABEL: Record<Change, string> = { read: 'Looks only', files: 'Makes files', live: 'Touches a Live set: needs you', server: 'Starts a server' };
export const LEVEL_LABEL = { run: 'ran read-only', help: 'printed its help', exists: 'files found, not run' } as const;

const txt = (p: string) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const mtime = (p: string) => { try { return statSync(p).mtimeMs / 1000; } catch { return 0; } };

export function load(path: string): Sheet | null {
  try { return JSON.parse(readFileSync(path, 'utf8')) as Sheet; } catch { return null; }
}

/** A folder as you'd type it in a shell: the home folder as ~, quoted after ~/ when it has spaces. */
export function shellPath(abs: string, home = homedir()): string {
  const r = abs === home ? '~' : abs.startsWith(home + '/') ? '~/' + abs.slice(home.length + 1) : abs;
  if (!/[\s'"$`\\]/.test(r)) return r;
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  return r.startsWith('~/') ? `~/${q(r.slice(2))}` : q(r);
}

/** {root} becomes the project folder (as a shell path). */
export const withRoot = (s: string, root: string) => s.replaceAll('{root}', root);
/** The <placeholders> still to fill in. */
export const holes = (s: string) => [...s.matchAll(/<([^<>]+)>/g)].map((m) => m[1]);
/** Fills <name> placeholders; each value is shell-quoted when the slot isn't already inside quotes. */
export function fill(s: string, values: Record<string, string>): string {
  return s.replace(/("?)<([^<>]+)>("?)/g, (all, a: string, k: string, b: string) => {
    if (!(k in values)) return all;
    const v = values[k];
    return a && b ? `"${v.replace(/(["\\$`])/g, '\\$1')}"` : `${a}${/[\s'"$`\\]/.test(v) ? `'${v.replace(/'/g, `'\\''`)}'` : v}${b}`;
  });
}

export const tierOf = (i: { runs_on?: string }): Tier => parseTier(i.runs_on) ?? 'script';

// ---------------------------------------------------------------- markdown twin

/** The cheat sheet as markdown. Pure: the same sheet and root always give the same text. */
export function render(sheet: Sheet, root: string): string {
  const R = (s: string) => withRoot(s, root);
  const out: string[] = [
    '---', 'title: Command center', 'order: 2', '---', '',
    '# Command center', '',
    '<!-- Made from command-center.json by `cd ' + R('{root}') + '/Tools/ozo && bun run command-md`. Edit the JSON, then run that; a test checks the two match. -->', '',
    'Every command here works from any folder: each one starts with `cd` into the right place or uses a full path. Copy the grey block, paste it into Terminal.', '',
    `Python is \`${sheet.python ?? 'python3'}\` everywhere${sheet.python === 'python3.11' ? ' (plain `python3` on this Mac is a newer Python without numpy, so the render and audio tools fail with it)' : ''}. Words in \`<angle brackets>\` are yours to fill in.`, '',
    'Each command says whether it **looks only**, **makes files**, **touches a Live set** (that one needs you) or **starts a server**, and what it runs on (Script, Local AI, Paid).', '',
    'What needs you right now (watcher off, sets not collected or without a demo, sounds waiting, open items, services down) is live in ozo: **Command center**, the first page in the rail (http://127.0.0.1:47137/#/command).', '',
    '## Contents', '',
    ...sheet.groups.map((g) => `- [${g.title}](#${g.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')})`), '',
  ];
  for (const g of sheet.groups) {
    out.push(`## ${g.title}`, '', g.line, '');
    for (const i of g.items) {
      out.push(`### ${i.title}`, '', i.what, '', '```sh', R(i.cmd), '```', '');
      const tier = tierOf(i);
      const bits = [`**${CHANGE_LABEL[i.changes]}**`, { script: 'Script', local: 'Local AI', cloud: 'Free cloud', paid: 'Paid' }[tier]];
      if (i.url) bits.push(`<${i.url}>`);
      if (i.tool) bits.push(`ozo can run it (\`${i.tool.name}\`)`);
      out.push(bits.join(' · '), '');
      if (i.needs) out.push(`> **Needs you:** ${R(i.needs)}`, '');
      out.push(i.verified ? `<small>Checked ${i.verified}.</small>` : '<small>**Not verified yet.**</small>', '');
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

// ---------------------------------------------------------------- needs you now

export interface Fix { item: string; title: string; cmd: string; values?: Record<string, string> }
export interface Need { id: string; tone: 'act' | 'look'; title: string; detail: string; fixes: Fix[]; list?: { text: string; sub?: string; fix?: Fix }[]; more?: number }

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };

export function readCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return head ? body.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? '']))) : [];
}

/** What needs you, worked out from the project's files now. Services are added by `services()`. */
export function needs(sheet: Sheet, project: string, root: string): Need[] {
  const cfg = sheet.needs ?? {};
  const items = new Map(sheet.groups.flatMap((g) => g.items).map((i) => [i.id, i]));
  const fixOf = (id: string | undefined, values?: Record<string, string>): Fix | null => {
    const i = id ? items.get(id) : undefined;
    return i ? { item: i.id, title: i.title, cmd: withRoot(values ? fill(i.cmd, values) : i.cmd, root), values } : null;
  };
  const fixes = (...ids: (string | undefined)[]) => ids.map((x) => fixOf(x)).filter(Boolean) as Fix[];
  const out: Need[] = [];

  for (const w of cfg.watchers ?? []) {
    const pid = Number(txt(join(project, w.pidfile)).trim());
    if (!(pid > 0 && alive(pid))) out.push({ id: `watcher:${w.id}`, tone: 'act', title: w.title, detail: w.detail, fixes: fixes(w.fix) });
  }

  if (cfg.sets) {
    let rows: { set: string; name: string; project: string; uncollected: number; missing: number; demo: string; last_saved?: string }[] = [];
    try { rows = JSON.parse(txt(join(project, cfg.sets.file))).sets ?? []; } catch { /* no table yet */ }
    const skipped = rows.filter((r) => (cfg.sets!.skip ?? []).some((s) => r.set.startsWith(s)));
    const sets = rows.filter((r) => !skipped.includes(r));
    const note = skipped.length ? ` (${skipped.length} lesson sets left out)` : '';
    const where = (r: (typeof rows)[number]) => r.project.split('/').slice(1).join('/') || r.project;
    const uncol = sets.filter((r) => r.uncollected > 0).sort((a, b) => b.uncollected - a.uncollected);
    if (uncol.length) out.push({
      id: 'sets:collect', tone: 'act', title: `${uncol.length} set${uncol.length > 1 ? 's use' : ' uses'} samples from outside the song folder`,
      detail: `Collect copies them into the song so it still opens if a sample moves. Look first (changes nothing), then collect with --apply, then reopen the set in Live${note}.`,
      fixes: fixes(cfg.sets.collect, 'keeper-collect-apply'),
      list: uncol.map((r) => ({ text: r.name, sub: `${where(r)} · ${r.uncollected} not collected`, fix: fixOf(cfg.sets!.collect, { set: r.set }) ?? undefined })),
    });
    const miss = sets.filter((r) => r.missing > 0);
    if (miss.length) out.push({
      id: 'sets:missing', tone: 'act', title: `${miss.length} set${miss.length > 1 ? 's have' : ' has'} missing samples`,
      detail: 'Live will ask for these when you open the set. Check lists which ones; keeper never guesses a replacement.',
      fixes: [],
      list: miss.map((r) => ({ text: r.name, sub: `${where(r)} · ${r.missing} missing`, fix: fixOf(cfg.sets!.missing, { 'set or folder': r.set }) ?? undefined })),
    });
    const nodemo = sets.filter((r) => r.demo !== 'this version');
    if (nodemo.length) out.push({
      id: 'sets:demo', tone: 'look', title: `${nodemo.length} set${nodemo.length > 1 ? 's have' : ' has'} no demo of the version you saved`,
      detail: `Export audio from Live into the song folder (or a Demo folder beside it) so the latest version can be heard without opening it${note}.`,
      fixes: fixes(cfg.sets.demo),
      list: nodemo.map((r) => ({ text: r.name, sub: `${where(r)} · ${r.demo === 'older' ? 'demo is older than the save' : 'no demo yet'}` })),
    });
  }

  for (const c of cfg.catalogs ?? []) {
    const rows = readCsv(txt(join(project, c.file))).filter((r) => r[c.column] === c.value);
    if (!rows.length) continue;
    const kinds = c.kind ? Object.entries(rows.reduce<Record<string, number>>((m, r) => { m[r[c.kind!] || 'other'] = (m[r[c.kind!] || 'other'] ?? 0) + 1; return m; }, {})).map(([k, n]) => `${n} ${k}${n > 1 ? 's' : ''}`).join(', ') : '';
    out.push({
      id: `catalog:${c.id}`, tone: 'act', title: `${rows.length} ${c.title.charAt(0).toLowerCase()}${c.title.slice(1)}`, detail: kinds ? `${kinds}. Only you approve or reject.` : 'Only you approve or reject.',
      fixes: fixes(c.fix, ...(c.also ?? [])),
      list: rows.slice(-40).reverse().map((r) => ({ text: r[c.label], sub: [c.kind ? r[c.kind] : '', c.name ? r[c.name] : ''].filter(Boolean).join(' · ') })), more: Math.max(0, rows.length - 40),
    });
  }

  if (cfg.session) {
    const dir = join(project, cfg.session.dir);
    let files: string[] = [];
    try { files = readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md'); } catch { /* none */ }
    const latest = files.sort((a, b) => mtime(join(dir, b)) - mtime(join(dir, a)))[0];
    const open = latest ? openItems(txt(join(dir, latest))) : [];
    if (open.length) out.push({ id: 'session:open', tone: 'look', title: `${open.length} open item${open.length > 1 ? 's' : ''} from ${latest.replace(/\.md$/, '')}`, detail: `From the Open section of ${cfg.session.dir}/${latest}.`, fixes: [], list: open.map((t) => ({ text: t })) });
  }
  return out;
}

/** Is something listening on this loopback port? */
export function listening(port: number, timeout = 400): Promise<boolean> {
  return new Promise((res) => {
    const s = connect({ host: '127.0.0.1', port });
    const done = (v: boolean) => { s.destroy(); res(v); };
    s.setTimeout(timeout, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

export async function services(list: Service[], allowed: (t: Tier) => boolean) {
  const shown = list.filter((s) => allowed(tierOf(s)));
  return Promise.all(shown.map(async (s) => ({ ...s, up: await listening(s.port) })));
}

export const homeRoot = (project: string) => shellPath(project);
export const sheetPath = (project: string, override?: string | null) => join(project, override || DEFAULT_FILE);
export const mdPath = (json: string) => json.replace(/\.json$/, '.md');
export const exists = existsSync;
