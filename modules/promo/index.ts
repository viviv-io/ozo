// Promo (the Command center's marketing section, dev build only): reads the promo kit's folders, never writes them.
// Each piece is ~/singularity/viviv/personal/promo/<YYYY-MM-DD>-<slug>/ with piece.json (optional), post.md (captions
// per platform, "### Draft n" drafts, an "## Alt text" list) and files named <format>-<W>x<H>.<ext>. The shape was
// agreed with the promo kit's agent on 6 Dec 2026. What the owner ticks by hand (status, where and when it was posted,
// the post calendar) lives in one state file of ours, .command-state.json, so the kit's files stay the kit's.
// Nothing here posts anywhere or holds a platform key: the page links to each platform's own compose page.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';

export type Status = 'draft' | 'picked' | 'posted';
export const STATUSES: Status[] = ['draft', 'picked', 'posted'];
export interface Posted { where: string; date: string; url?: string }
export interface PieceFile { file: string; size: string | null; w: number | null; h: number | null; kind: 'image' | 'loop'; platforms: string[]; alt: string | null }
export interface Caption { platform: string; drafts: string[] }
export interface Piece { id: string; slug: string; title: string; date: string; pass: string | null; status: Status; posted: Posted[]; teaser: boolean; files: PieceFile[]; captions: Caption[]; altAll: string | null; hasPost: boolean }
export interface CalRow { id: string; date: string; where: string; piece: string | null; note: string; done: boolean; dropped?: boolean }
export interface State { pieces: Record<string, { status?: Status; posted?: Posted[] }>; calendar: CalRow[] }
export interface Platform { id: string; name: string; compose: string }

const HOME = homedir();
export const PROMO_DIR = process.env.OZO_PROMO_DIR ?? join(HOME, 'singularity/viviv/personal/promo');
export const DESIGN_PASS = process.env.OZO_DESIGN_PASS ?? join(HOME, 'singularity/viviv/personal/design-pass');
export const STATE_FILE = '.command-state.json';
const PIECE_DIR = /^(\d{4}-\d{2}-\d{2})-([a-z0-9][a-z0-9._-]*)$/i;
const MEDIA: Record<string, 'image' | 'loop'> = { '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.svg': 'image', '.gif': 'loop', '.mp4': 'loop', '.webm': 'loop', '.mov': 'loop' };
export const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.md': 'text/markdown; charset=utf-8' };

/** The platforms' own compose pages (no keys, no posting from here). Order is the order the page shows them. */
export const PLATFORMS: Platform[] = [
  { id: 'x', name: 'X', compose: 'https://x.com/compose/post' },
  { id: 'bluesky', name: 'Bluesky', compose: 'https://bsky.app/intent/compose' },
  { id: 'instagram', name: 'Instagram', compose: 'https://www.instagram.com/' },
  { id: 'threads', name: 'Threads', compose: 'https://www.threads.net/intent/post' },
  { id: 'tiktok', name: 'TikTok / Shorts', compose: 'https://www.tiktok.com/upload' },
  { id: 'youtube', name: 'YouTube', compose: 'https://studio.youtube.com/' },
  { id: 'mastodon', name: 'Mastodon', compose: 'https://mastodon.social/publish' },
  { id: 'web', name: 'Web', compose: '' },
];

/** "square-1080x1080.png" → 1080 × 1080. */
export function sizeOf(file: string): { size: string | null; w: number | null; h: number | null } {
  const m = /(\d{2,5})x(\d{2,5})/i.exec(file);
  return m ? { size: `${m[1]}x${m[2]}`, w: Number(m[1]), h: Number(m[2]) } : { size: null, w: null, h: null };
}

/** post.md → captions per platform (drafts split on "### Draft n") and alt text (per file, or one paragraph). */
export function parsePost(md: string): { captions: Caption[]; alt: Record<string, string>; altAll: string | null } {
  const body = md.replace(/^---\n[\s\S]*?\n---\n/, '');
  const parts = body.split(/^## +/m).slice(1);
  const captions: Caption[] = []; const alt: Record<string, string> = {}; let altAll: string | null = null;
  for (const part of parts) {
    const nl = part.indexOf('\n'); const head = (nl < 0 ? part : part.slice(0, nl)).trim(); const text = nl < 0 ? '' : part.slice(nl + 1);
    if (/^alt( text)?$/i.test(head)) {
      const lines = text.split('\n').map((l) => /^\s*[-*]\s+`?([^`:]+?)`?\s*:\s*(.+)$/.exec(l)).filter(Boolean) as RegExpExecArray[];
      if (lines.length) for (const m of lines) alt[m[1]!.trim()] = m[2]!.trim();
      else altAll = text.trim() || null;
      continue;
    }
    const drafts = text.split(/^### +.*$/m).map((d) => d.trim()).filter(Boolean);
    captions.push({ platform: head.toLowerCase().replace(/\s+.*$/, ''), drafts });
  }
  return { captions, alt, altAll };
}

const readJson = <T>(p: string): T | null => { try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return null; } };

export function readState(dir = PROMO_DIR): State {
  const s = readJson<Partial<State>>(join(dir, STATE_FILE));
  return { pieces: s?.pieces ?? {}, calendar: Array.isArray(s?.calendar) ? s!.calendar : [] };
}
export function writeState(s: State, dir = PROMO_DIR) {
  const p = join(dir, STATE_FILE), tmp = p + '.tmp';
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n'); renameSync(tmp, p);
}

interface PieceJson { slug?: string; title?: string; pass?: string; date?: string; status?: Status; teaser?: boolean; posted?: Posted[]; files?: { file: string; size?: string; platforms?: string[]; kind?: 'image' | 'loop' }[]; alt?: Record<string, string> }

export function readPiece(id: string, dir = PROMO_DIR, state: State = readState(dir)): Piece | null {
  const m = PIECE_DIR.exec(id); if (!m) return null;
  const root = join(dir, id); if (!existsSync(root) || !statSync(root).isDirectory()) return null;
  const pj = readJson<PieceJson>(join(root, 'piece.json')) ?? {};
  const postPath = join(root, 'post.md'); const hasPost = existsSync(postPath);
  const post = hasPost ? parsePost(readFileSync(postPath, 'utf8')) : { captions: [], alt: {}, altAll: null };
  const alt = { ...post.alt, ...(pj.alt ?? {}) };
  const listed: NonNullable<PieceJson['files']> = pj.files?.length ? pj.files : readdirSync(root).filter((f) => MEDIA[extname(f).toLowerCase()]).sort().map((file) => ({ file }));
  const files: PieceFile[] = listed.filter((f) => typeof f.file === 'string' && !f.file.includes('/') && existsSync(join(root, f.file))).map((f) => {
    const s = f.size ? sizeOf(f.size) : sizeOf(f.file);
    return { file: f.file, ...s, kind: f.kind ?? MEDIA[extname(f.file).toLowerCase()] ?? 'image', platforms: f.platforms ?? [], alt: alt[f.file] ?? post.altAll };
  });
  const mine = state.pieces[id] ?? {};
  const status = mine.status ?? (STATUSES.includes(pj.status as Status) ? pj.status! : 'draft');
  return { id, slug: pj.slug ?? m[2]!, title: pj.title ?? m[2]!.replace(/[-_]+/g, ' '), date: pj.date ?? m[1]!, pass: pj.pass ?? null, status, posted: mine.posted ?? pj.posted ?? [], teaser: Boolean(pj.teaser), files, captions: post.captions, altAll: post.altAll, hasPost };
}

export function listPieces(dir = PROMO_DIR): Piece[] {
  if (!existsSync(dir)) return [];
  const state = readState(dir);
  return readdirSync(dir).filter((n) => PIECE_DIR.test(n)).sort().reverse().map((n) => readPiece(n, dir, state)).filter((p): p is Piece => p !== null);
}

/** A file inside one piece's folder, or null for anything that would leave it. */
export function pieceFile(id: string, file: string, dir = PROMO_DIR): string | null {
  if (!PIECE_DIR.test(id) || !file || file.includes('/') || file.includes('\\') || file.startsWith('.')) return null;
  const root = resolve(dir, id), abs = resolve(root, file);
  if (!abs.startsWith(root + sep) || !existsSync(abs) || !statSync(abs).isFile()) return null;
  return MIME[extname(abs).toLowerCase()] ? abs : null;
}
export const pieceDir = (id: string, dir = PROMO_DIR) => (PIECE_DIR.test(id) && existsSync(join(dir, id)) ? join(dir, id) : null);

/** Design passes with at least one pick: the ones "Make promo from pass" can render. */
export function pickedPasses(dp = DESIGN_PASS): { name: string; picks: number; last: string | null }[] {
  const root = join(dp, 'passes'); if (!existsSync(root)) return [];
  return readdirSync(root).filter((n) => /^[a-z0-9][a-z0-9_-]*$/i.test(n)).flatMap((name) => {
    const f = join(root, name, 'picks.jsonl'); if (!existsSync(f)) return [];
    const lines = readFileSync(f, 'utf8').split('\n').filter((l) => l.trim());
    if (!lines.length) return [];
    let last: string | null = null; try { last = (JSON.parse(lines.at(-1)!) as { at?: string }).at ?? null; } catch { /* keep null */ }
    return [{ name, picks: lines.length, last }];
  }).sort((a, b) => (b.last ?? '').localeCompare(a.last ?? ''));
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Applies one hand-made change to the state: status, a posted mark, or a calendar row (add, tick, drop; never delete). */
export function applyChange(s: State, c: Record<string, unknown>, pieces: string[], now = new Date()): State {
  const today = now.toISOString().slice(0, 10);
  const op = String(c.op ?? '');
  if (op === 'status') {
    const id = String(c.piece ?? ''); const st = c.status as Status;
    if (!pieces.includes(id)) throw new Error('no such piece');
    if (!STATUSES.includes(st)) throw new Error('status is draft, picked or posted');
    s.pieces[id] = { ...s.pieces[id], status: st };
    return s;
  }
  if (op === 'posted') {
    const id = String(c.piece ?? ''); const where = String(c.where ?? '').trim().slice(0, 40); const date = String(c.date ?? today);
    if (!pieces.includes(id)) throw new Error('no such piece');
    if (!where) throw new Error('say where it was posted');
    if (!DATE.test(date)) throw new Error('date is YYYY-MM-DD');
    const url = typeof c.url === 'string' && /^https:\/\//.test(c.url) ? c.url.slice(0, 300) : undefined;
    s.pieces[id] = { ...s.pieces[id], status: 'posted', posted: [...(s.pieces[id]?.posted ?? []), { where, date, ...(url ? { url } : {}) }] };
    return s;
  }
  if (op === 'cal-add') {
    const date = String(c.date ?? ''); const where = String(c.where ?? '').trim().slice(0, 40);
    if (!DATE.test(date)) throw new Error('date is YYYY-MM-DD');
    const piece = c.piece ? String(c.piece) : null;
    if (piece && !pieces.includes(piece)) throw new Error('no such piece');
    s.calendar.push({ id: `${date}-${s.calendar.length + 1}`, date, where, piece, note: String(c.note ?? '').slice(0, 200), done: false });
    return s;
  }
  if (op === 'cal-tick' || op === 'cal-drop') {
    const row = s.calendar.find((r) => r.id === c.id); if (!row) throw new Error('no such row');
    if (op === 'cal-tick') row.done = Boolean(c.done); else row.dropped = c.dropped !== false;
    return s;
  }
  throw new Error('unknown change');
}
