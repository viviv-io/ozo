// The context menu every sound row brings: play, credit and rights, tags, smear and meld, longer, stage, Finder.
// Rows call soundProps(sound) and spread it; the selection (for meld) lives here too.
import { bus } from '../../modules/audio';
import { audioUrl, emit, go, post } from '../api';
import { contextProps, type ContextSection } from './contextMenu';
import { Glyph } from './glyphs';
import { confirm, promptText, toast } from 'maia-ui';

export interface SoundLike { id: string; path: string; name: string; pool?: string; status?: string; tags?: string[] }

// ---- selection for meld (and bulk actions later)
let selected: SoundLike[] = [];
const selSubs = new Set<() => void>();
export const selection = () => selected;
export const onSelection = (f: () => void) => { selSubs.add(f); return () => { selSubs.delete(f); }; };
export function toggleSelect(s: SoundLike) {
  selected = selected.some((x) => x.path === s.path) ? selected.filter((x) => x.path !== s.path) : [...selected, s].slice(-12);
  selSubs.forEach((f) => f());
}
export const clearSelection = () => { selected = []; selSubs.forEach((f) => f()); };

let vocab: string[] = [];
export const setVocab = (v: string[]) => { vocab = v; };
let changed: () => void = () => {};
/** Pages set this to reload after a tag or rights edit. */
export const onSoundChanged = (f: () => void) => { changed = f; };

export async function showCredit(path: string) {
  const r = await fetch(`/api/credits?p=${encodeURIComponent(path)}`).then((x) => x.json());
  const c = r[path]; toast(c ? c.line : 'No credit found', c?.rights === 'unknown' ? 'warn' : 'ok');
}

export function soundSections(s: SoundLike): ContextSection[] {
  const sel = selection();
  const inSel = sel.some((x) => x.path === s.path);
  const review = s.id.startsWith('review:');
  const staged = s.id.startsWith('stg-') || s.id.startsWith('vt-');
  const rights = (r: string) => async () => { await post('/api/rights', { path: s.path, rights: r }); toast(`${s.name}: ${r}`); changed(); };
  return [
    { items: [
      { id: 'play', label: 'Play', icon: <Glyph name="play" />, run: () => bus.play(audioUrl(s.path), s.name) },
      { id: 'credit', label: 'Show Credit', icon: <Glyph name="credit" />, keywords: ['who', 'maker', 'pack'], run: () => showCredit(s.path) },
      { id: 'finder', label: 'Show in Finder', icon: <Glyph name="folder" />, run: () => post('/api/reveal', { path: s.path }).catch((e) => toast(e.message, 'error')) },
    ] },
    { title: 'Rights', items: [
      { id: 'r-yours', label: 'Mark as Mine', keywords: ['rights', 'own'], run: rights('yours') },
      { id: 'r-lic', label: 'Mark as Licensed for Use', keywords: ['rights', 'royalty'], run: rights('licensed for use') },
      { id: 'r-share', label: 'Mark as Shareable', keywords: ['rights', 'cc0'], run: rights('shareable') },
      { id: 'r-unk', label: 'Clear Rights Mark', keywords: ['rights', 'unknown'], run: rights('unknown') },
    ] },
    { title: 'Tags', items: [
      { id: 'tag-add', label: 'Add Tag…', icon: <Glyph name="tag" />, run: async () => {
        const t = await promptText({ title: `Tag ${s.name}`, ok: 'Add', input: { placeholder: 'a word from the vocabulary', list: vocab } });
        if (t) { await post('/api/tags/add', { key: s.id, tag: t }).then(() => toast(`Tagged ${t}`)).catch((e) => toast(e.message, 'error')); changed(); }
      } },
      ...(s.tags ?? []).slice(0, 6).map((t) => ({ id: `tag-rm-${t}`, label: `Remove “${t}”`, run: async () => { await post('/api/tags/remove', { key: s.id, tag: t }).then(() => toast(`Removed ${t}`)).catch((e) => toast(e.message, 'error')); changed(); } })),
    ] },
    { title: 'Make', items: [
      { id: 'smear', label: 'Smear…', icon: <Glyph name="meld" />, keywords: ['stretch', 'paulstretch', 'granular', 'tape'], run: () => { emit({ type: 'smear', files: [s.path] }); go(`/meld?f=${encodeURIComponent(s.path)}`); } },
      { id: 'sel', label: inSel ? 'Take Out of Selection' : `Add to Selection (${sel.length})`, keywords: ['select', 'meld', 'seed'], checked: inSel, run: () => toggleSelect(s) },
      ...(sel.length >= 1 && !inSel && sel.length < 4 ? [{ id: 'meld', label: `Meld With ${sel.length} Selected`, keywords: ['blend', 'mix'], run: () => go(`/meld?${[...sel, s].map((x) => `f=${encodeURIComponent(x.path)}`).join('&')}`) }] : []),
      { id: 'seed', label: sel.length && !inSel ? `Start a Song From These (${sel.length + 1})` : sel.length > 1 ? `Start a Song From These (${sel.length})` : 'Start a Song From This', icon: <Glyph name="song" />, keywords: ['seed', 'songflow', 'new song'],
        run: () => { const list = inSel || !sel.length ? (sel.length ? sel : [s]) : [...sel, s]; go(`/songs?${list.map((x) => `seed=${encodeURIComponent(x.path)}`).join('&')}`); } },
      ...(review ? [{ id: 'longer', label: 'Make a Longer Version', keywords: ['bars', 'extend'], run: async () => { await post('/api/review/longer', { path: s.path.replace(/^Staging\/Glitch Review\//, '') }).then(() => toast('Longer version made')).catch((e) => toast(e.message, 'error')); } }] : []),
      ...(!staged && !review ? [{ id: 'stage', label: 'Stage for Review…', keywords: ['staging', 'waiting'], run: async () => {
        if (!(await confirm({ title: `Stage ${s.name}?`, body: 'stage.py copies it into Staging as waiting. The original is not moved.', ok: 'Stage' }))) return;
        post('/api/stage/add', { path: s.path, confirmed: true, tags: (s.tags ?? []).join(', ') }).then((j) => emit({ type: 'job', job: j })).catch((e) => toast(e.message, 'error'));
      } }] : []),
    ] },
  ];
}
export const soundProps = (s: SoundLike) => contextProps(() => soundSections(s), s.name);
