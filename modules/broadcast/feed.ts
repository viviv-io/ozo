// The station's feed: the owner's own finished music. Sources, scanned (never changed, never re-encoded):
//  - Broadcast/Inbox/** in the project (git-ignored): anything dropped there is his, on air unless the gate refuses it;
//  - his song renders (Songs/<song>/*.wav, the mastered one when there is one), judged by the song's provenance;
//  - opt-in: Songs/<song>/Export/** and keeper's Songs/<song>/Demo/** (demos stay off air until ticked).
// Each file is measured once (duration, loudness, true peak; BPM and key when the name or spec.json has them) and
// gets a playback gain to about -14 LUFS with a -1 dBTP ceiling, kept in Broadcast/catalog.json (git-ignored).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, openSync, readSync, closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { neverMatch, parseNever, safeTitle, songVerdict, type NeverRule, type Provenance, type Verdict } from './rights';
import { ROT_DEFAULTS, type Play, type RotSettings } from './rotation';

export const AUDIO_EXT = /\.(wav|aiff?|flac|mp3)$/i;
export type Source = 'inbox' | 'render' | 'export' | 'demo';
export interface Track {
  id: string; rel: string; source: Source; title: string; origin: 'own';
  seconds: number | null; bpm: number | null; key: string | null;
  lufs: number | null; truePeak: number | null; gainDb: number; measured: 'ffmpeg' | 'header' | null;
  size: number; mtime: number; added: number;
  rights: Verdict; ticked: boolean; onAir: boolean; favourite: boolean; removed: boolean;
}
export interface SpaceSettings { on: boolean; amount: number }
import { mergeLayout, OVERLAY_DEFAULTS, type Corner, type OverlayLayout } from './layout';
export { OVERLAY_DEFAULTS, type Corner, type OverlayLayout };
export interface FeedSettings extends RotSettings { watchExports: boolean; watchDemos: boolean; includeRenders: boolean; targetLufs: number; ceilingDbtp: number; space: SpaceSettings; monetised: boolean; overlay: OverlayLayout }
export const FEED_DEFAULTS: FeedSettings = { ...ROT_DEFAULTS, watchExports: false, watchDemos: false, includeRenders: true, targetLufs: -14, ceilingDbtp: -1, space: { on: false, amount: 0.5 }, monetised: true, overlay: structuredClone(OVERLAY_DEFAULTS) };
/** the owner's choice per Holo look (on air or not), with when he made it. Missing: the licence class's default. */
export interface LookChoice { onAir: boolean; at: number }
export interface Catalog { version: 1; settings: FeedSettings; tracks: Record<string, Track>; plays: Play[]; looks: Record<string, LookChoice> }

// ---------- loudness ----------
/** Gain to the target, never pushing the true peak past the ceiling. Rounded to 0.1 dB, kept within -24..+12. */
export function loudnessGain(lufs: number | null, truePeak: number | null, target = -14, ceiling = -1): number {
  if (lufs === null || !isFinite(lufs)) return 0;
  let g = target - lufs;
  if (truePeak !== null && isFinite(truePeak)) g = Math.min(g, ceiling - truePeak);
  return Math.round(Math.max(-24, Math.min(12, g)) * 10) / 10;
}
/** The summary ffmpeg's ebur128 filter prints at the end (I: … LUFS, Peak: … dBFS). */
export function parseEbur128(text: string): { lufs: number | null; truePeak: number | null } {
  const tail = text.slice(text.lastIndexOf('Summary:') >= 0 ? text.lastIndexOf('Summary:') : 0);
  const i = /I:\s*(-?[\d.]+|-inf)\s*LUFS/.exec(tail), p = /True peak:\s*\n\s*Peak:\s*(-?[\d.]+|-inf)\s*dBFS/.exec(tail);
  const num = (m: RegExpExecArray | null) => (m && m[1] !== '-inf' ? Number(m[1]) : null);
  return { lufs: num(i), truePeak: num(p) };
}
/** BPM and key from a name like "Night Drive 170bpm F#m" (cheap; null when absent). */
export function nameHints(name: string): { bpm: number | null; key: string | null } {
  const b = /(\d{2,3}(?:\.\d+)?)\s?bpm/i.exec(name);
  const k = /(?:^|[\s_-])([A-G][#b♯♭]?)\s?(maj(?:or)?|min(?:or)?|m)(?=$|[\s_.-])/.exec(name);
  return { bpm: b ? Number(b[1]) : null, key: k ? `${k[1]} ${/^m(in)?/i.test(k[2]) && k[2] !== 'maj' ? 'minor' : 'major'}` : null };
}
/** Duration of a WAV from its header (no ffmpeg needed). */
export function wavSeconds(file: string): number | null {
  try {
    const fd = openSync(file, 'r'); const b = Buffer.alloc(4096); const n = readSync(fd, b, 0, 4096, 0); closeSync(fd);
    if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return null;
    let o = 12, rate = 0, block = 0;
    while (o + 8 <= n) {
      const id = b.toString('ascii', o, o + 4), len = b.readUInt32LE(o + 4);
      if (id === 'fmt ') { rate = b.readUInt32LE(o + 12); block = b.readUInt16LE(o + 20); }
      if (id === 'data') { const size = len === 0xffffffff ? statSync(file).size - o - 8 : len; return rate && block ? size / block / rate : null; }
      o += 8 + len + (len & 1);
    }
  } catch { /* unreadable */ }
  return null;
}

export const tool = (name: 'ffmpeg' | 'ffprobe') => Bun.which(name) ?? (existsSync(`/opt/homebrew/bin/${name}`) ? `/opt/homebrew/bin/${name}` : existsSync(`/usr/local/bin/${name}`) ? `/usr/local/bin/${name}` : null);

async function runText(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn(argv, { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
}
/** Duration and loudness with ffmpeg when it is there; else the WAV header's duration only. */
export async function measure(file: string): Promise<Pick<Track, 'seconds' | 'lufs' | 'truePeak' | 'measured'>> {
  const ff = tool('ffmpeg'), fp = tool('ffprobe');
  if (ff && fp) {
    const d = await runText([fp, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    const l = await runText([ff, '-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'ebur128=peak=true', '-f', 'null', '-']);
    const e = parseEbur128(l.err);
    const seconds = Number(d.out.trim());
    return { seconds: isFinite(seconds) && seconds > 0 ? seconds : null, ...e, measured: 'ffmpeg' };
  }
  return { seconds: wavSeconds(file), lufs: null, truePeak: null, measured: 'header' };
}

// ---------- the catalog file ----------
export class Feed {
  readonly file: string;
  readonly inbox: string;
  cat: Catalog;
  scanning = false;
  lastScan = 0;
  constructor(readonly root: string, readonly home = homedir()) {
    this.file = join(root, 'Broadcast', 'catalog.json');
    this.inbox = join(root, 'Broadcast', 'Inbox');
    this.cat = this.load();
  }
  private load(): Catalog {
    try {
      const c = JSON.parse(readFileSync(this.file, 'utf8')) as Catalog;
      const overlay = mergeLayout(OVERLAY_DEFAULTS, c.settings?.overlay);
      return { version: 1, settings: { ...FEED_DEFAULTS, ...c.settings, space: { ...FEED_DEFAULTS.space, ...c.settings?.space }, overlay }, tracks: c.tracks ?? {}, plays: c.plays ?? [], looks: c.looks ?? {} };
    } catch { return { version: 1, settings: { ...FEED_DEFAULTS }, tracks: {}, plays: [], looks: {} }; }
  }
  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    // The station's folder (catalog, inbox) is local to this machine: keep it out of git without touching .gitignore.
    const ignore = join(dirname(this.file), '.gitignore');
    if (!existsSync(ignore)) writeFileSync(ignore, '# The broadcast station\'s catalog and inbox: local to this machine, never committed.\n*\n');
    const tmp = this.file + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.cat, null, 1));
    renameSync(tmp, this.file);
  }
  never(): NeverRule[] {
    const f = join(this.root, 'Docs', 'never-distribute.txt');
    return existsSync(f) ? parseNever(readFileSync(f, 'utf8'), this.home, this.root) : [];
  }

  /** Every candidate file now: project-relative path and source. */
  candidates(): { rel: string; source: Source }[] {
    const s = this.cat.settings, out: { rel: string; source: Source }[] = [];
    const walk = (dir: string, source: Source, depth = 4) => {
      if (!existsSync(dir) || depth < 0) return;
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p, source, depth - 1);
        else if (e.isFile() && AUDIO_EXT.test(e.name)) out.push({ rel: relative(this.root, p), source });
      }
    };
    walk(this.inbox, 'inbox');
    const songs = join(this.root, 'Songs');
    if (existsSync(songs)) for (const d of readdirSync(songs, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.')) continue;
      const dir = join(songs, d.name);
      if (s.includeRenders) {
        const wavs = readdirSync(dir).filter((n) => AUDIO_EXT.test(n));
        // the mastered render when there is one, else each render
        const masters = wavs.filter((n) => /\(master\)/i.test(n));
        for (const n of masters.length ? masters : wavs) out.push({ rel: relative(this.root, join(dir, n)), source: 'render' });
      }
      if (s.watchExports) walk(join(dir, 'Export'), 'export');
      if (s.watchDemos) walk(join(dir, 'Demo'), 'demo');
    }
    return out;
  }

  /** The song folder a file belongs to (Songs/<song>/…), or for an inbox file, a song folder with the same name. */
  songDir(rel: string): string | null {
    const parts = rel.split(sep);
    if (parts[0] === 'Songs' && parts.length > 2) return join(this.root, 'Songs', parts[1]);
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const t = norm(safeTitle(basename(rel)));
    const songs = join(this.root, 'Songs');
    if (!existsSync(songs)) return null;
    const hit = readdirSync(songs).find((n) => norm(n) === t);
    return hit ? join(songs, hit) : null;
  }
  private json<T>(p: string): T | null { try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return null; } }

  /** The rights verdict and screen title for one file (no measuring). */
  judge(rel: string, source: Source, rules = this.never()): { rights: Verdict; title: string; bpm: number | null; key: string | null } {
    const abs = join(this.root, rel);
    const dir = this.songDir(rel);
    const spec = dir ? this.json<{ title?: string; bpm?: number; key?: string }>(join(dir, 'spec.json')) : null;
    const hints = nameHints(basename(rel));
    let name = spec?.title || (dir && source !== 'inbox' ? basename(dir) : basename(rel));
    // A song folder holding several sketches (no master): tell them apart by the file's own name.
    if (dir && source !== 'inbox' && !/\(master\)/i.test(rel)) {
      let siblings = 0; try { siblings = readdirSync(join(this.root, rel, '..')).filter((n) => /\.(wav|aiff?|flac|mp3)$/i.test(n)).length; } catch { /* gone */ }
      if (siblings > 1) name = `${name} · ${basename(rel).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ')}`;
    }
    const title = safeTitle(name, [basename(this.home)]);
    const hit = neverMatch(abs, rules);
    if (hit) return { rights: { status: 'refused', why: `never-distribute: ${hit.why}` }, title, bpm: null, key: null };
    const prov = dir ? this.json<Provenance>(join(dir, 'provenance.json')) : null;
    let rights = songVerdict(prov, { requireProvenance: source !== 'inbox' });
    if (rights.status === 'ok' && prov?.samples) for (const x of prov.samples) {
      const h = x.file ? neverMatch(x.file, rules) : null;
      if (h) { rights = { status: 'refused', why: `uses a never-distribute sound: ${h.why}` }; break; }
    }
    return { rights, title, bpm: spec?.bpm ?? hints.bpm, key: spec?.key ?? hints.key };
  }

  /** Pick up new and changed files, re-judge every track (rules may have changed), measure what needs it. */
  async scan(measureFn = measure): Promise<{ added: number; measured: number }> {
    if (this.scanning) return { added: 0, measured: 0 };
    this.scanning = true;
    let added = 0, measured = 0;
    try {
      const rules = this.never(), s = this.cat.settings, seen = new Set<string>();
      for (const c of this.candidates()) {
        const abs = join(this.root, c.rel);
        let st; try { st = statSync(abs); } catch { continue; }
        const id = createHash('sha1').update(c.rel).digest('hex').slice(0, 12);
        seen.add(id);
        const j = this.judge(c.rel, c.source, rules);
        let t = this.cat.tracks[id];
        if (!t) {
          t = { id, rel: c.rel, source: c.source, origin: 'own', title: j.title, seconds: null, bpm: j.bpm, key: j.key, lufs: null, truePeak: null, gainDb: 0, measured: null, size: st.size, mtime: st.mtimeMs, added: Date.now(), rights: j.rights, ticked: false, onAir: j.rights.status === 'ok' && c.source !== 'demo', favourite: false, removed: false };
          this.cat.tracks[id] = t; added++;
        } else {
          const changed = t.size !== st.size || t.mtime !== st.mtimeMs;
          Object.assign(t, { source: c.source, title: j.title, rights: j.rights, bpm: t.bpm ?? j.bpm, key: t.key ?? j.key });
          if (changed) { t.size = st.size; t.mtime = st.mtimeMs; t.measured = null; }
          if (j.rights.status === 'refused') t.onAir = false;
        }
        if (!t.measured && t.rights.status !== 'refused') { Object.assign(t, await measureFn(abs)); measured++; }
        t.gainDb = loudnessGain(t.lufs, t.truePeak, s.targetLufs, s.ceilingDbtp);
      }
      // a file that is gone stays in the catalog (its history and choices), but off air
      for (const t of Object.values(this.cat.tracks)) if (!seen.has(t.id)) t.onAir = false;
      const week = Date.now() - 7 * 86400_000;
      this.cat.plays = this.cat.plays.filter((p) => p.t >= week);
      this.lastScan = Date.now();
      this.save();
    } finally { this.scanning = false; }
    return { added, measured };
  }

  /** On air now: not removed, toggled on, and cleared (ok, or check and ticked). */
  eligible(t: Track): boolean { return !t.removed && t.onAir && (t.rights.status === 'ok' || (t.rights.status === 'check' && t.ticked)) && existsSync(join(this.root, t.rel)); }
  list(): Track[] { return Object.values(this.cat.tracks).sort((a, b) => a.title.localeCompare(b.title)); }
  onAir(): Track[] { return this.list().filter((t) => this.eligible(t)); }

  /** Dashboard edits: on air, ticked (rights checked), favourite, removed. Refused tracks can't be put on air. */
  set(id: string, patch: Partial<Pick<Track, 'onAir' | 'ticked' | 'favourite' | 'removed'>>): Track {
    const t = this.cat.tracks[id];
    if (!t) throw new Error('no such track');
    for (const k of ['onAir', 'ticked', 'favourite', 'removed'] as const) if (typeof patch[k] === 'boolean') t[k] = patch[k]!;
    if (t.rights.status === 'refused') t.onAir = false;
    if (patch.ticked === true && patch.onAir === undefined && t.rights.status === 'check') t.onAir = true;
    if (patch.removed === false && patch.onAir === undefined) t.onAir = t.rights.status !== 'refused';
    this.save();
    return t;
  }
  setSettings(patch: Partial<FeedSettings>) {
    const s = this.cat.settings;
    for (const k of ['songEveryMin', 'fillMin', 'noRepeatHours', 'favouriteWeight', 'targetLufs', 'ceilingDbtp'] as const) if (typeof patch[k] === 'number' && isFinite(patch[k]!)) s[k] = patch[k]!;
    for (const k of ['watchExports', 'watchDemos', 'includeRenders', 'monetised'] as const) if (typeof patch[k] === 'boolean') s[k] = patch[k]!;
    if (patch.overlay) s.overlay = mergeLayout(s.overlay, patch.overlay);
    if (patch.space) s.space = { on: Boolean(patch.space.on ?? s.space.on), amount: Math.max(0, Math.min(1, Number(patch.space.amount ?? s.space.amount))) };
    for (const t of Object.values(this.cat.tracks)) t.gainDb = loudnessGain(t.lufs, t.truePeak, s.targetLufs, s.ceilingDbtp);
    this.save();
  }
  played(id: string, t = Date.now()) { this.cat.plays.push({ id, t }); this.save(); }
  /** the owner's on-air choice for one look (the licence gate still applies on top). */
  setLook(id: string, onAir: boolean) { this.cat.looks[id] = { onAir, at: Date.now() }; this.save(); }
}
export const extOf = (rel: string) => extname(rel).toLowerCase();
