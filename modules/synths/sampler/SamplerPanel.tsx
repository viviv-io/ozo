// The sampler's own panel on its demo page: the Pool browser (search, type, tags and moods, audition), the loaded
// sounds with their roots, the key and velocity zones, the waveform with region, loop and slice marks, and kits.
// Every control is maia-ui's; the waveform is a canvas in maia-ui's ScopeFrame.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge, Chip, ChipRow, Checkbox, NumberField, PaneGroup, PickList, PillButton, ScopeFrame, ScrollArea, SearchField, Select, Table, TextField,
} from 'maia-ui';
import { type Zone, autoMap, noteName, velocityPair } from './dsp';
import type { LoadedSample, SamplerEngine } from './engine';
import { type Kit, type PoolItem, search, stagedIn } from './kit';
import './sampler.css';

const API = '/api/sampler';

/** Counts plays per sound and sends them to the plays log every few seconds (credits read it by vt id). */
function usePlayLog(engine: SamplerEngine, kit: string) {
  const counts = useRef(new Map<string, number>());
  const [logged, setLogged] = useKept('logged', 0);
  const kitRef = useRef(kit); kitRef.current = kit;
  useEffect(() => {
    engine.onPlay = (id) => counts.current.set(id, (counts.current.get(id) ?? 0) + 1);
    const flush = () => {
      if (!counts.current.size) return;
      const plays = [...counts.current].map(([id, count]) => ({ id, count }));
      counts.current.clear();
      void fetch(`${API}/plays`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plays, kit: kitRef.current }) })
        .then((r) => r.json()).then((r: { logged?: number }) => setLogged((n) => n + (r.logged ?? 0))).catch(() => {});
    };
    const t = setInterval(flush, 5000);
    window.addEventListener('pagehide', flush);
    return () => { clearInterval(t); window.removeEventListener('pagehide', flush); flush(); engine.onPlay = null; };
  }, [engine]);
  return logged;
}

function Wave({ s, values }: { s: LoadedSample | undefined; values: Record<string, number> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current, g = c?.getContext('2d');
    if (!c || !g) return;
    const w = (c.width = c.clientWidth * devicePixelRatio), h = (c.height = c.clientHeight * devicePixelRatio);
    g.clearRect(0, 0, w, h);
    if (!s) return;
    const css = getComputedStyle(c);
    const ink = css.getPropertyValue('--ink').trim() || '#ddd', accent = css.getPropertyValue('--accent').trim() || '#8fb3ff';
    const d = s.channels[0]!, per = Math.max(1, Math.floor(d.length / w));
    g.fillStyle = ink; g.globalAlpha = 0.75;
    for (let x = 0; x < w; x++) {
      let lo = 0, hi = 0;
      for (let i = x * per; i < (x + 1) * per && i < d.length; i++) { const v = d[i]!; if (v < lo) lo = v; if (v > hi) hi = v; }
      g.fillRect(x, h / 2 - hi * h * 0.45, 1, Math.max(1, (hi - lo) * h * 0.45));
    }
    const rev = values.reverse === 1;
    const X = (f: number) => (rev ? 1 - f : f) * w;
    g.globalAlpha = 0.18; g.fillStyle = accent;
    const a = X(Math.min(values['region.start']!, values['region.end']!)), b = X(Math.max(values['region.start']!, values['region.end']!));
    g.fillRect(Math.min(a, b), 0, Math.abs(b - a), h);
    g.globalAlpha = 0.9; g.strokeStyle = accent; g.lineWidth = devicePixelRatio;
    const line = (x: number, dash: number[]) => { g.setLineDash(dash); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); };
    if (values.mode === 2) for (const p of s.slices) line(X(p / s.length), [3, 3]);
    else if (values['loop.on'] === 1 && values.mode === 0) { line(X(values['loop.start']!), []); line(X(values['loop.end']!), []); }
    g.setLineDash([]); g.globalAlpha = 1;
  }, [s, values]);
  const label = s ? `${s.id} · root ${noteName(s.root)} (${s.rootFrom}) · ${(s.length / s.rate).toFixed(2)} s${values.mode === 2 ? ` · ${s.slices.length} slices` : ''}` : 'No sound picked yet';
  return <ScopeFrame canvasRef={ref} height={120} label={label} />;
}

/** Panel state that outlives a remount (loading a kit remounts the controls so they show the kit's values). */
const KEPT = new Map<string, unknown>();
function useKept<T>(key: string, initial: T | (() => T)) {
  const [v, setV] = useState<T>(() => (KEPT.has(key) ? (KEPT.get(key) as T) : typeof initial === 'function' ? (initial as () => T)() : initial));
  // Written through at once, so a value set just before a remount is the one the new panel starts with.
  const set = useCallback((next: T | ((old: T) => T)) => {
    const val = typeof next === 'function' ? (next as (old: T) => T)((KEPT.has(key) ? KEPT.get(key) : v) as T) : next;
    KEPT.set(key, val); setV(val);
  }, [key, v]);
  return [v, set] as const;
}

export function SamplerPanel({ engine, values, onKitParams }: { engine: SamplerEngine; values: Record<string, number>; onKitParams: () => void }) {
  const [staged, setStaged] = useKept('staged', false);
  const [items, setItems] = useState<PoolItem[]>([]);
  const [error, setError] = useState('');
  const [q, setQ] = useKept('q', '');
  const [kind, setKind] = useKept('kind', '');
  const [tags, setTags] = useKept<string[]>('tags', []);
  const [pick, setPick] = useKept('pick', '');
  const [loaded, setLoaded] = useState<LoadedSample[]>(() => engine.loaded());
  const [zones, setZones] = useState<Zone[]>(() => engine.getZones());
  const [focus, setFocus] = useKept('focus', '');
  const [busy, setBusy] = useKept('busy', '');
  const [kitName, setKitName] = useKept('kitName', '');
  const [kits, setKits] = useState<string[]>([]);
  const [kitPick, setKitPick] = useKept('kitPick', '');
  const [pair, setPair] = useState<{ soft: string; hard: string; split: number }>({ soft: '', hard: '', split: 0.6 });
  const stop = useRef<(() => void) | null>(null);
  const logged = usePlayLog(engine, kitName);

  useEffect(() => {
    fetch(`${API}/sounds${staged ? '?staged=1' : ''}`).then((r) => r.json()).then((d: { items: PoolItem[] }) => { setItems(d.items); setError(''); })
      .catch((e) => setError(`Could not read the sound list: ${String(e)}`));
  }, [staged]);
  const refreshKits = useCallback(() => { fetch(`${API}/kits`).then((r) => r.json()).then((d: { kits: string[] }) => setKits(d.kits)).catch(() => {}); }, []);
  useEffect(refreshKits, [refreshKits]);

  const kinds = useMemo(() => [...new Set(items.map((i) => i.kind).filter(Boolean))].sort(), [items]);
  const tagCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) for (const t of i.tags) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 24);
  }, [items]);
  const moods = useMemo(() => new Set(items.flatMap((i) => i.moods)), [items]);
  const shown = useMemo(() => search(items, q, kind, tags), [items, q, kind, tags]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const sync = () => { setLoaded(engine.loaded()); setZones(engine.getZones()); };
  const commitZones = (z: Zone[]) => { engine.setZones(z); setZones(engine.getZones()); };

  const load = async (id: string): Promise<LoadedSample | null> => {
    const it = byId.get(id);
    setBusy(`Loading ${id}…`);
    try {
      const s = await engine.loadUrl(id, `${API}/audio?id=${encodeURIComponent(id)}${id.startsWith('stg-') ? '&staged=1' : ''}`, it?.key ?? '');
      sync(); setFocus(id); setBusy('');
      return s;
    } catch (e) { setBusy(''); setError(String(e)); return null; }
  };
  const audition = async (id: string) => {
    stop.current?.();
    if (await load(id)) stop.current = engine.audition(id);
  };
  const addToKeys = async (id: string) => {
    if (!(await load(id))) return;
    const z = engine.getZones();
    if (z.some((x) => x.sound === id)) return;
    commitZones(autoMap([...z.filter((x) => x.velLo === 0 && x.velHi === 1).map((x) => ({ sound: x.sound, root: x.root })), { sound: id, root: engine.sample(id)!.root }]));
  };
  const useForSlices = async (id: string) => {
    if (!(await load(id))) return;
    engine.setSliceSound(id);
    engine.setParam('mode', 2);
    onKitParams();
    sync();
  };
  const setRoot = (id: string, n: number) => { engine.setRoot(id, n); sync(); };
  const makePair = () => {
    const soft = engine.sample(pair.soft), hard = engine.sample(pair.hard);
    if (!soft || !hard) return;
    // The pair takes the keys the two sounds had (the whole keyboard if neither was mapped yet); other zones stay.
    const all = engine.getZones();
    const mine = all.filter((z) => z.sound === soft.id || z.sound === hard.id);
    const others = all.filter((z) => !mine.includes(z));
    const lo = mine.length ? Math.min(...mine.map((z) => z.lo)) : 0, hi = mine.length ? Math.max(...mine.map((z) => z.hi)) : 127;
    commitZones([...velocityPair({ lo, hi, root: soft.root }, soft.id, hard.id, pair.split), ...others]);
  };
  const editZone = (i: number, k: keyof Zone, v: number) => commitZones(zones.map((z, j) => (j === i ? { ...z, [k]: v } : z)));
  const removeZone = (i: number) => commitZones(zones.filter((_, j) => j !== i));

  const kitOf = (): Kit => ({
    format: 'ozo-sampler-kit', version: 1, name: kitName, saved: new Date().toISOString().slice(0, 10),
    sounds: engine.loaded().map((s) => ({ id: s.id, root: s.root, rootFrom: s.rootFrom, slices: s.slices })),
    zones: engine.getZones(), sliceSound: engine.getSliceSound(), params: Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)])),
  });
  const saveKit = async () => {
    const r = await fetch(`${API}/kits`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(kitOf()) });
    const d = (await r.json()) as { name?: string; error?: string };
    if (d.error) setError(d.error); else { setBusy(`Saved kit ${d.name}`); refreshKits(); }
  };
  const loadKit = async (name: string) => {
    setKitPick(name);
    const k = (await (await fetch(`${API}/kits/${encodeURIComponent(name)}`)).json()) as Kit & { error?: string };
    if (k.error) { setError(k.error); return; }
    const staged = stagedIn(k);
    if (staged.length) setStaged(true);
    engine.start();
    for (const s of k.sounds) { if (await load(s.id)) { engine.setRoot(s.id, s.root); if (s.slices) engine.setSlices(s.id, s.slices); } }
    for (const [id, v] of Object.entries(k.params)) { try { engine.setParam(id, v); } catch { /* a param from a newer kit */ } }
    engine.setZones(k.zones); engine.setSliceSound(k.sliceSound);
    setKitName(k.name); onKitParams(); sync();
    setBusy(staged.length ? `Loaded ${k.name}: uses staged (not approved) ${staged.join(', ')}` : `Loaded ${k.name}`);
  };

  const label = (id: string) => { const it = byId.get(id); return it && !it.approved ? `${id} (staged)` : id; };
  const focused = engine.sample(focus) ?? loaded[0];

  return (
    <div className="smp">
      <PaneGroup title="Pool">
        <div className="smp-bar">
          <SearchField value={q} onChange={setQ} placeholder="Search id, name, tags" label="Search the Pool" />
          <Select label="Type" value={kind} onChange={setKind} options={[{ value: '', label: 'Any type' }, ...kinds.map((k) => ({ value: k, label: k }))]} />
          <Checkbox label="Include staged (not approved)" checked={staged} onChange={setStaged} description="Off by default. Staged items are shown with their stg id." />
        </div>
        {tagCounts.length > 0 && (
          <ChipRow>
            {tagCounts.map(([t, n]) => (
              <Chip key={t} label={moods.has(t) ? `mood: ${t}` : t} count={n} active={tags.includes(t)} onClick={() => setTags((s) => (s.includes(t) ? s.filter((x) => x !== t) : [...s, t]))} />
            ))}
          </ChipRow>
        )}
        <ScrollArea label="Sounds" maxHeight={220}>
          <PickList label="Sounds" value={pick} onPick={setPick} empty={error || (items.length ? 'Nothing matches.' : 'No approved sounds listed.')}
            items={shown.map((it) => ({
              id: it.id, text: `${it.id} ${it.name}`, label: <span>{it.name}</span>,
meta: <span className="smp-meta">{it.approved ? it.id : <Badge tone="warn">{it.id} not approved</Badge>} · {it.kind}{it.bpm ? ` · ${it.bpm} BPM` : ''}{it.key ? ` · ${it.key}` : ''}</span>,
            }))} />
        </ScrollArea>
        <div className="smp-bar">
          <PillButton size="sm" disabled={!pick} onClick={() => void audition(pick)}>Audition</PillButton>
          <PillButton size="sm" disabled={!pick} onClick={() => { stop.current?.(); stop.current = null; }}>Stop</PillButton>
          <PillButton size="sm" disabled={!pick} onClick={() => void addToKeys(pick)}>Add to keys</PillButton>
          <PillButton size="sm" disabled={!pick} onClick={() => void useForSlices(pick)}>Slice this loop</PillButton>
          <span className="syn-dim">{busy || error}</span>
        </div>
      </PaneGroup>

      <Wave s={focused} values={values} />

      <PaneGroup title="Zones">
        <Table label="Key and velocity zones" rows={zones} rowKey={(z, i) => `${z.sound}-${i}`} empty="Add sounds to the keys from the Pool."
          columns={[
            { key: 'sound', label: 'Sound', render: (z) => label(z.sound) },
            { key: 'lo', label: 'Low key', render: (z, i) => <NumberField label={`Low key ${noteName(z.lo)}`} value={z.lo} min={0} max={127} onChange={(v) => editZone(i, 'lo', v)} /> },
            { key: 'hi', label: 'High key', render: (z, i) => <NumberField label={`High key ${noteName(z.hi)}`} value={z.hi} min={0} max={127} onChange={(v) => editZone(i, 'hi', v)} /> },
            { key: 'root', label: 'Root', render: (z) => <NumberField label={`Root ${noteName(z.root)}`} value={z.root} min={0} max={127} onChange={(v) => setRoot(z.sound, v)} /> },
            { key: 'vel', label: 'Velocity', render: (z) => `${Math.round(z.velLo * 127)} to ${Math.round(z.velHi * 127)}` },
            { key: 'x', label: 'Remove', render: (z, i) => <PillButton size="sm" aria-label={`Remove the zone ${noteName(z.lo)} to ${noteName(z.hi)}`} onClick={() => removeZone(i)}>Remove</PillButton> },
          ]} />
        <div className="smp-bar">
          <PillButton size="sm" disabled={loaded.length < 1} onClick={() => commitZones(autoMap(loaded.map((s) => ({ sound: s.id, root: s.root }))))}>Spread all by root</PillButton>
          <Select label="Soft" value={pair.soft} onChange={(v) => setPair((p) => ({ ...p, soft: v }))} options={[{ value: '', label: 'Soft sound' }, ...loaded.map((s) => ({ value: s.id, label: label(s.id) }))]} />
          <Select label="Hard" value={pair.hard} onChange={(v) => setPair((p) => ({ ...p, hard: v }))} options={[{ value: '', label: 'Hard sound' }, ...loaded.map((s) => ({ value: s.id, label: label(s.id) }))]} />
          <NumberField label="Split velocity" value={Math.round(pair.split * 127)} min={1} max={126} onChange={(v) => setPair((p) => ({ ...p, split: v / 127 }))} />
          <PillButton size="sm" disabled={!pair.soft || !pair.hard || pair.soft === pair.hard} onClick={makePair}>Make velocity pair</PillButton>
        </div>
      </PaneGroup>

      <PaneGroup title="Kit">
        <div className="smp-bar">
          <TextField label="Kit name" value={kitName} onChange={setKitName} placeholder="Night kit" />
          <PillButton size="sm" disabled={!kitName.trim() || !loaded.length} onClick={() => void saveKit()}>Save kit</PillButton>
          <Select label="Saved kits" value={kitPick} onChange={(v) => void loadKit(v)} options={[{ value: '', label: kits.length ? 'Load a kit' : 'No kits yet' }, ...kits.map((k) => ({ value: k, label: k }))]} />
          <span className="syn-dim">Kits keep sound ids and settings only, never audio. Plays logged for credits: {logged}.</span>
        </div>
      </PaneGroup>
    </div>
  );
}
