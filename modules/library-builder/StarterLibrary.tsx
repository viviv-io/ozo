// bilib on the Library page: the starter-library wizard (genres from the genre matrix, key and scale, tempo range,
// size), the batch with progress and Cancel, and what it made: play, drag out, more like this, make a kit, names
// from a local model, export (folder or zip) and, on the dev server, a batch to Staging. maia-ui controls only.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Checkbox, Chip, ChipRow, EmptyState, NumberField, PillButton, PlayButton, PrimaryButton, Progress, RangeSlider, Segmented, Select } from 'maia-ui';
import { dragItem, downloadZip, exportFolder, forget, importCaptures, loadAll, makeKit, modelNames, runBatch, save, stageBatch, urlsOf, voxStyleIds, type Progress as Prog } from './builder';
import { sortItems } from './measure';
import { GENRES, NOTE_NAMES, SCALES, keyLabel, planLibrary, sizeTotal, variations } from './plan';
import { CATEGORIES, CATEGORY_LABEL, CATEGORY_SHORT, type BuildOptions, type BuiltItem, type Category, type Kit, type Size } from './types';
import './builder.css';

const PREFS = 'ozo:bilib:v1';
const DEFAULTS: BuildOptions = { genres: ['techno'], root: 9, scale: 'minor', tempo: [120, 140], size: 'small', seed: 1 };
const loadPrefs = (): BuildOptions => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS) ?? '{}') }; } catch { return DEFAULTS; } };
const families = [...new Set(GENRES.map((g) => g.family))];

declare const __OZO_DEV__: boolean;
declare const __OZO_AI__: boolean;

export default function StarterLibrary({ open = true }: { open?: boolean }) {
  const [o, setO] = useState<BuildOptions>(loadPrefs);
  const [fam, setFam] = useState(() => GENRES.find((g) => g.id === o.genres[0])?.family ?? families[0]!);
  const [items, setItems] = useState<BuiltItem[]>([]);
  const [prog, setProg] = useState<Prog | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [kits, setKits] = useState<Kit[]>([]);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [filter, setFilter] = useState<Category | 'all'>('all');
  const [playing, setPlaying] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const styles = useRef<string[]>([]);

  useEffect(() => { localStorage.setItem(PREFS, JSON.stringify(o)); }, [o]);
  useEffect(() => { loadAll().then(setItems).catch(() => {}); voxStyleIds().then((s) => { styles.current = s; }).catch(() => {}); return () => abort.current?.abort(); }, []);

  const total = sizeTotal(o.size, o.genres.length, o.only);
  const shown = useMemo(() => sortItems(items).filter((b) => filter === 'all' || b.spec.category === filter), [items, filter]);
  const picked = items.filter((b) => sel.has(b.spec.id));
  const busy = !!prog && prog.done < prog.total && !abort.current?.signal.aborted;
  const set = <K extends keyof BuildOptions>(k: K, v: BuildOptions[K]) => setO((x) => ({ ...x, [k]: v }));
  const say = (text: string, error = false) => setMsg({ text, error });

  async function run(specs: ReturnType<typeof planLibrary>, what: string) {
    abort.current = new AbortController();
    const fresh = specs.filter((s) => !items.some((b) => b.spec.id === s.id));
    if (!fresh.length) { say(`${what}: already made (same seed). Change the seed for new sounds.`); return; }
    say(`${what}: rendering ${fresh.length}…`);
    const t0 = performance.now();
    const made = await runBatch(fresh, { signal: abort.current.signal, onProgress: setProg, onItem: (b) => setItems((xs) => [...xs.filter((x) => x.spec.id !== b.spec.id), b]) });
    const stopped = abort.current.signal.aborted;
    setProg(null);
    say(`${what}: ${made.length} of ${fresh.length} made in ${Math.round((performance.now() - t0) / 1000)} s${stopped ? ', cancelled' : ''}.`);
  }

  const build = () => run(planLibrary(o, styles.current), 'Starter library');
  const more = () => run(picked.filter((b) => b.spec.seed || b.spec.notes.length).flatMap((b) => variations(b.spec, 3, Date.now() % 1e6)), 'More like this');
  const kit = () => {
    const k = makeKit(`${keyLabel(o.root, o.scale)} kit ${kits.length + 1}`, picked);
    setKits((ks) => [...ks, k]);
    say(`Kit "${k.name}": ${k.slots.length} sounds on ${k.slots.map((s) => s.note).join(', ')}. It goes into the pack's Kits folder.`);
  };
  const meta = () => ({ title: `ozo starter ${o.genres.map((g) => GENRES.find((x) => x.id === g)?.label.split(' / ')[0]).join(' + ')} ${keyLabel(o.root, o.scale)}`, key: keyLabel(o.root, o.scale), genres: o.genres, tempo: o.tempo, seed: o.seed, size: o.size, createdAt: new Date().toISOString() });
  const exportAs = async (how: 'zip' | 'folder') => {
    const list = picked.length ? picked : items;
    try {
      if (how === 'zip') { const n = await downloadZip(list, kits, meta()); say(`Zip: ${list.length} sounds, ${(n / 1048576).toFixed(1)} MB.`); }
      else { const n = await exportFolder(list, kits, meta()); say(`Folder: ${n} files written.`); }
    } catch (e) { say(e instanceof Error ? e.message : String(e), true); }
  };
  const stage = async () => {
    const list = picked.length ? picked : items.filter((b) => !b.spec.tags.includes('capture'));
    say(`Staging ${list.length}…`);
    const r = await stageBatch(list, `bilib ${new Date().toISOString().slice(0, 10)} seed ${o.seed}`);
    say(`Staged ${r.staged.length} (${r.staged[0]?.stg ?? ''}${r.staged.length > 1 ? ` to ${r.staged.at(-1)!.stg}` : ''}) waiting for review${r.failed.length ? `; ${r.failed.length} failed: ${r.failed[0]}` : ''}.`, r.failed.length > 0);
  };
  const names = async () => {
    const list = (picked.length ? picked : items).slice(0, 40);
    say(`Asking the local model for ${list.length} names…`);
    const r: { names: Record<string, string>; host: string; error?: string } = await modelNames(list).catch((e) => ({ names: {}, host: '', error: String(e) }));
    const n = Object.keys(r.names).length;
    for (const b of list) if (r.names[b.spec.id]) { const nb = { ...b, spec: { ...b.spec, name: r.names[b.spec.id]! }, sidecar: { ...b.sidecar, name: r.names[b.spec.id]! } }; await save(nb); setItems((xs) => xs.map((x) => (x.spec.id === b.spec.id ? nb : x))); }
    say(r.error ? `Names: ${r.error}${r.host ? ` (${r.host})` : ''}. Kept the plain names.` : `Names: ${n} of ${list.length} passed the check (qwen3:8b on ${r.host}); the rest keep their plain names.`, !!r.error);
  };
  const captures = async () => { say('Bringing in captures…'); const c = await importCaptures(); setItems(await loadAll()); say(c.length ? `${c.length} captures measured and tagged.` : 'No captures yet: Keep a take from any engine first.'); };
  const drop = async () => { await forget([...sel]); setItems((xs) => xs.filter((x) => !sel.has(x.spec.id))); setSel(new Set()); };
  const play = (b: BuiltItem) => {
    audio.current?.pause();
    if (playing === b.spec.id) { setPlaying(null); return; }
    const a = new Audio(urlsOf(b).wav);
    a.onended = () => setPlaying(null);
    void a.play(); audio.current = a; setPlaying(b.spec.id);
  };
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  if (!open) return null;
  return (
    <section className="bilib card stack" aria-label="Library builder">
      <header className="bilib-head">
        <h2>Build a library</h2>
        <p className="dim">Original sounds from ozo's own engines, in your key and tempo: drums, bass, leads, stabs, loops, textures, FX and vocal chops. Every file has its recipe beside it; nothing from anyone else.</p>
      </header>

      <div className="bilib-step">
        <span className="bilib-n">1</span>
        <div className="stack">
          <ChipRow>{families.map((f) => <Chip key={f} label={f} active={fam === f} count={GENRES.filter((g) => g.family === f && o.genres.includes(g.id)).length || undefined} onClick={() => setFam(f)} />)}</ChipRow>
          <ChipRow>{GENRES.filter((g) => g.family === fam).map((g) => (
            <Chip key={g.id} label={g.label} active={o.genres.includes(g.id)} onClick={() => set('genres', o.genres.includes(g.id) ? o.genres.filter((x) => x !== g.id) : [...o.genres, g.id].slice(-4))} />
          ))}</ChipRow>
          <p className="faint bilib-small">Genres: {o.genres.map((g) => GENRES.find((x) => x.id === g)?.label).join(', ') || 'pick at least one'} (up to four).</p>
        </div>
      </div>

      <div className="bilib-step">
        <span className="bilib-n">2</span>
        <div className="bilib-row">
          <Select label="Key" value={String(o.root)} options={NOTE_NAMES.map((n, i) => ({ value: String(i), label: n }))} onChange={(v) => set('root', Number(v))} />
          <Segmented label="Scale" value={o.scale} options={Object.entries(SCALES).slice(0, 5).map(([value, s]) => ({ value, label: s.label }))} onChange={(v) => set('scale', v)} />
          <span className="bilib-range"><RangeSlider label="Tempo" min={60} max={180} value={o.tempo} onChange={(v) => set('tempo', v)} format={(n) => `${n} BPM`} /></span>
        </div>
      </div>

      <div className="bilib-step">
        <span className="bilib-n">3</span>
        <div className="stack">
          <div className="bilib-row">
            <Segmented<Size> label="Size" value={o.size} options={(['small', 'medium', 'large'] as Size[]).map((s) => ({ value: s, label: `${s} · ${sizeTotal(s, Math.max(1, o.genres.length), o.only)}` }))} onChange={(v) => set('size', v)} />
            <span className="bilib-seed"><NumberField label="Seed" value={o.seed} min={1} max={999999} onChange={(v) => set('seed', Math.max(1, Math.round(v)))} action={<PillButton size="sm" onClick={() => set('seed', 1 + Math.floor(Math.random() * 999998))}>New</PillButton>} /></span>
          </div>
          <ChipRow>{CATEGORIES.map((c) => {
            const on = !o.only || o.only.includes(c);
            return <Chip key={c} label={CATEGORY_LABEL[c]} active={on} onClick={() => { const cur = o.only ?? [...CATEGORIES]; const next = on ? cur.filter((x) => x !== c) : [...cur, c]; set('only', next.length === CATEGORIES.length ? undefined : next); }} />;
          })}</ChipRow>
        </div>
      </div>

      <div className="bilib-row">
        {busy
          ? <PillButton danger onClick={() => abort.current?.abort()}>Cancel</PillButton>
          : <PrimaryButton disabled={!o.genres.length || total === 0} onClick={build}>Build {total} sounds</PrimaryButton>}
        <PillButton size="sm" disabled={busy} onClick={captures}>Bring in captures</PillButton>
        <span className="faint bilib-small">Renders offline, one at a time; same seed, same sounds.</span>
      </div>
      {prog && <Progress label={prog.current ? `Rendering ${prog.current}` : 'Rendering'} value={prog.total ? prog.done / prog.total : undefined} display={`${prog.done} of ${prog.total}${prog.failed.length ? ` · ${prog.failed.length} failed` : ''}`} />}
      {msg && <p className="bilib-msg" data-error={msg.error || undefined} role="status">{msg.text}</p>}

      {items.length > 0 && <>
        <div className="bilib-row bilib-tools">
          <Segmented<Category | 'all'> label="Show" value={filter} options={[{ value: 'all', label: `All ${items.length}` }, ...CATEGORIES.filter((c) => items.some((b) => b.spec.category === c)).map((c) => ({ value: c, label: `${CATEGORY_SHORT[c]} ${items.filter((b) => b.spec.category === c).length}` }))]} onChange={setFilter} />
        </div>
        <div className="bilib-row bilib-tools">
          <span className="dim bilib-small">{sel.size ? `${sel.size} selected` : 'Select sounds to grow from them, or export everything.'}</span>
          <PillButton size="sm" disabled={!sel.size || busy} onClick={more}>More like this</PillButton>
          <PillButton size="sm" disabled={!sel.size} onClick={kit}>Make a kit</PillButton>
          {__OZO_AI__ && <PillButton size="sm" disabled={busy} onClick={names}>Name them (local model)</PillButton>}
          <PillButton size="sm" disabled={busy} onClick={() => exportAs('folder')}>Export folder</PillButton>
          <PillButton size="sm" disabled={busy} onClick={() => exportAs('zip')}>Download zip</PillButton>
          {__OZO_DEV__ && <PillButton size="sm" disabled={busy} onClick={stage}>Send to Staging</PillButton>}
          {sel.size > 0 && <PillButton size="sm" onClick={() => setSel(new Set())}>Clear</PillButton>}
          {sel.size > 0 && <PillButton size="sm" danger onClick={drop}>Remove from list</PillButton>}
        </div>
        {kits.length > 0 && <p className="faint bilib-small">Kits in the next export: {kits.map((k) => `${k.name} (${k.slots.length})`).join(', ')}</p>}
        <ul className="bilib-list" aria-label="Sounds made">
          {shown.map((b) => (
            <li key={b.spec.id} className="bilib-item" draggable onDragStart={(e) => dragItem(e, b)} data-selected={sel.has(b.spec.id) || undefined} title="Drag to Finder, a DAW, or an ozo page">
              <Checkbox label={<span className="visually-hidden">Select {b.spec.name}</span>} checked={sel.has(b.spec.id)} onChange={() => toggle(b.spec.id)} />
              <PlayButton small playing={playing === b.spec.id} onClick={() => play(b)} label={{ play: `Play ${b.spec.name}`, stop: 'Stop' }} stopKind="stop" />
              <span className="bilib-name">{b.spec.name}</span>
              <span className="bilib-meta faint">{b.spec.engineName}{b.spec.preset && b.spec.engine !== 'vox' ? ` · ${b.spec.preset}` : ''}{b.spec.tempo ? ` · ${b.spec.tempo} BPM${b.spec.bars ? ` · ${b.spec.bars} bars` : ''}` : ''} · {b.measure.lufs} LUFS · {b.measure.seconds.toFixed(2)} s</span>
              <span className="bilib-tags">{b.tags.filter((t) => !b.spec.tags.includes(t) || t === 'capture' || t === 'variation').slice(0, 6).map((t) => <Badge key={t}>{t}</Badge>)}</span>
            </li>
          ))}
        </ul>
      </>}
      {!items.length && !prog && <EmptyState compact>Nothing made yet. Pick a genre or two and Build: a small library takes a minute or two.</EmptyState>}
    </section>
  );
}
