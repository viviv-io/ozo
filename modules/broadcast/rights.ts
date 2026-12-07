// The rights gate for the station. Pure functions (tested): what may go on air, and why anything is kept off.
//  - refused: matches Docs/never-distribute.txt or is someone else's sound (a library sample). Can't be ticked on.
//  - check:   his song, but its provenance lists third-party or unknown samples, or says nothing. Off air until ticked.
//  - ok:      his own (his recordings, renders made only from his own sounds, synth-only Generate).
// Holo looks: originals and permissive licences only.

export type Verdict = { status: 'ok' | 'check' | 'refused'; why: string };

// ---------- never-distribute.txt ----------
export interface NeverRule { glob: string; why: string; rx: RegExp }
/** fnmatch, case-insensitive: '*' crosses folders, '?' one character, [..] a set. */
function globRx(glob: string): string {
  let s = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') { while (glob[i + 1] === '*') i++; s += '.*'; }
    else if (c === '?') s += '.';
    else if (c === '[') { const j = glob.indexOf(']', i + 1); if (j > i) { s += '[' + glob.slice(i + 1, j).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']'; i = j; } else s += '\\['; }
    else s += c.replace(/[.+^${}()|\\/]/g, '\\$&');
  }
  return s;
}
/** Lines are "<glob>  # reason" (or a tab, or " | "). ~ is the home folder; other globs are relative to the project. */
export function parseNever(text: string, home: string, root: string): NeverRule[] {
  const out: NeverRule[] = [];
  for (const line of text.split('\n')) {
    const t = line.trim(); if (!t || t.startsWith('#')) continue;
    const m = /^(.*?)(?:\s+#\s+|\t+|\s+\|\s+)(.*)$/.exec(t);
    let glob = (m ? m[1] : t).trim(); const why = (m ? m[2] : '').trim() || 'listed in never-distribute.txt';
    if (glob.startsWith('~/')) glob = home.replace(/\/+$/, '') + glob.slice(1);
    else if (!glob.startsWith('/') && !glob.startsWith('*')) glob = root.replace(/\/+$/, '') + '/' + glob;
    const g = globRx(glob.replace(/\/\*\*$/, ''));
    // the glob itself, anything under it, or any path ending in it
    out.push({ glob: (m ? m[1] : t).trim(), why, rx: new RegExp(`^(?:.*/)?${g.replace(/^\.\*/, '.*')}(?:/.*)?$`, 'i') });
  }
  return out;
}
export const neverMatch = (path: string, rules: readonly NeverRule[]) => rules.find((r) => r.rx.test(path)) ?? null;

// ---------- songs: provenance.json from Tools/provenance.py (Staging/credits.py credits each sample) ----------
export interface ProvSample { file?: string; own?: boolean; rights?: string; library?: string; origin?: string }
export interface Provenance { song?: string; samples?: ProvSample[]; renders?: { file: string }[]; master?: { output?: string; source?: string }[] }

/** His song, judged by its provenance (null: no provenance file). Every sample must be his for 'ok'. */
export function songVerdict(prov: Provenance | null, opts: { requireProvenance: boolean }): Verdict {
  if (!prov) return opts.requireProvenance ? { status: 'check', why: 'no provenance file: tick it if every sound in it is yours' } : { status: 'ok', why: 'your own music (dropped in the station inbox)' };
  const s = prov.samples;
  if (!Array.isArray(s)) return { status: 'check', why: 'its provenance lists no samples, so its sources are unclear' };
  const own = (x: ProvSample) => x.own === true || x.rights === 'yours';
  const others = s.filter((x) => !own(x));
  if (!others.length) return { status: 'ok', why: s.length ? `all ${s.length} sample${s.length === 1 ? '' : 's'} are yours` : 'no samples: synthesised' };
  const by: Record<string, number> = {};
  for (const x of others) { const k = x.rights === 'unknown' || /unknown/i.test(x.library ?? '') ? 'unknown' : (x.library || x.origin || 'third-party'); by[k] = (by[k] ?? 0) + 1; }
  const list = Object.entries(by).map(([k, n]) => `${k} ${n}`).join(', ');
  return { status: 'check', why: `uses ${others.length} sample${others.length === 1 ? '' : 's'} that aren't yours (${list})` };
}

// ---------- Pool/catalog.csv rows ----------
export function poolVerdict(row: Record<string, string>): Verdict {
  const origin = (row.origin ?? '').trim(), lic = (row.licence ?? '').trim();
  if (/^(own|yours|mine|recorded|resample|own recording)$/i.test(origin) && (!lic || /^(own|yours|original)$/i.test(lic))) return { status: 'ok', why: 'your own recording' };
  if (/library|splice|pack/i.test(origin) || lic) return { status: 'refused', why: `a library sample (${lic || origin}): fine inside your music, never on air raw` };
  return { status: 'refused', why: `origin unclear (${origin || 'blank'}): left out` };
}

// ---------- Generate: only rows that are yours ----------
export interface GenRowLike { id: string; path: string; rights: string; credit?: { rights?: string }; exclude?: string }
export const genRowOwn = (r: GenRowLike, rules: readonly NeverRule[] = []) => !r.exclude && r.rights === 'yours' && r.credit?.rights === 'yours' && !neverMatch(r.path, rules);

// ---------- Holo looks ----------
// Every look we hold a licence for is in the pool, and its licence is always shown:
//  - original: ours; carries the viviv mark. On air by default.
//  - open: a permissive licence (MIT, BSD, Apache, ISC, Zlib, CC0, CC-BY); carries its credit watermark, always. On by default.
//  - needs-ok: non-commercial, share-alike or no-derivatives (or another known licence): off until the owner turns it on, and
//    never on air while the stream is monetised if it is non-commercial.
//  - none: no licence, an unknown one, or no author: not in the station at all, and can't be turned on.
export const OPEN_LICENCES = ['MIT', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'ISC', 'Zlib', 'CC0-1.0', 'Unlicense', 'CC-BY-3.0', 'CC-BY-4.0'] as const;
export type LookClass = 'original' | 'open' | 'needs-ok' | 'none';
export interface LookOrigin { licence?: string; author?: string; status?: string; url?: string; source?: string }
export interface LookVerdict { cls: LookClass; why: string; nc: boolean; defaultOn: boolean }
export function lookClass(o: LookOrigin | null): LookVerdict {
  const no = (why: string): LookVerdict => ({ cls: 'none', why, nc: false, defaultOn: false });
  if (!o) return no('no licence: no credit entry');
  const lic = (o.licence ?? '').trim();
  if (!lic || /unknown|unclear|tbd|\?/i.test(lic)) return no('no licence: unknown');
  if (!o.author || /unknown/i.test(o.author)) return no('no licence: author unknown');
  if (lic === 'original') return { cls: 'original', why: 'original (viviv mark on screen)', nc: false, defaultOn: true };
  if ((OPEN_LICENCES as readonly string[]).includes(lic)) return { cls: 'open', why: `${lic}: credit on screen while it plays`, nc: false, defaultOn: true };
  const nc = /-NC\b|noncommercial|non-commercial/i.test(lic);
  return { cls: 'needs-ok', why: `${lic}: ${nc ? 'non-commercial, never while monetised' : 'share-alike or restricted'}: needs your OK before monetising`, nc, defaultOn: false };
}
/** On air now: in the pool, chosen (or on by default), and not non-commercial on a monetised stream. */
export const lookOnAir = (v: LookVerdict, choice: boolean | undefined, monetised: boolean) => v.cls !== 'none' && (choice ?? v.defaultOn) && !(v.nc && monetised);
/** Back-compat for callers wanting a plain verdict. */
export function lookVerdict(o: LookOrigin | null): Verdict {
  const v = lookClass(o);
  return { status: v.cls === 'none' ? 'refused' : v.cls === 'needs-ok' ? 'check' : 'ok', why: v.why };
}
/** The watermark line for a third-party look: title · author · licence · short source. Originals return null (they get the mark). */
export function creditWatermark(name: string, o: LookOrigin | null, maker = 'viviv'): string | null {
  if (!o || o.licence === 'original') return null;
  const author = (o.author ?? '').replace(/@maker/g, maker).replace(/;.*$/, '').replace(/\s*\(.*?\)\s*/g, ' ').trim();
  const src = (o.url ?? '').replace(/^[a-z]+:\/\//i, '').replace(/^www\./, '').replace(/\/+$/, '');
  return [name, author, o.licence, src].filter(Boolean).join(' · ');
}

// ---------- what an overlay may say ----------
/** A title fit for the screen: no folders, no extension, no home or user names, no file-ish suffixes. */
export function safeTitle(name: string, banned: readonly string[] = []): string {
  let t = name.split(/[\\/]/).pop() ?? '';
  t = t.replace(/\.(wav|aiff?|flac|mp3|m4a|ogg)$/i, '').replace(/\s*\((preview|master|seed \d+|final|export)\)/gi, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  for (const b of banned) if (b && b.length > 2) t = t.split(new RegExp(b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig')).join('').trim();
  return t || 'Untitled';
}
