// The instrument pools overlay: pick which synth voices lead each genre, how often, and which genres keep pipip.
// A tuning tool for ozo fm (7 Dec 2026): every control is maia-ui's. Changes apply from the next phrase written and
// are kept on this machine (leadPoolsStore.ts); "Copy settings" gives JSON to paste into leadPick.ts as the new
// built-in. Nothing here plays audio by itself: "Tune here" only moves the puck to the genre.
import { useMemo, useState } from 'react';
import { Badge, Chip, ChipRow, Collapsible, Dialog, PillButton, SearchField, Select, Slider, TextField, Toggle } from 'maia-ui';
import { ALL_GENRES, FAMILIES, type Genre } from './genres';
import { ENGINE_LABEL, isChipGenre, isTuned, leadPools, poolFor, voiceCatalog, voiceFor, voiceName, type LeadEngine, type LeadPools } from './leadPick';
import { applyPools, parsePools, poolsText } from './leadPoolsStore';

/** The settings with one genre's pool (or chip flag) changed; a pool equal to nothing set is kept as written. */
export function withPool(p: LeadPools, genre: string, pool: [string, number][]): LeadPools { return { ...p, pools: { ...p.pools, [genre]: pool } }; }
export function withoutGenre(p: LeadPools, genre: string, builtinChip: boolean): LeadPools {
  const pools = { ...p.pools }; delete pools[genre];
  const chip = p.chip ? p.chip.filter((g) => g !== genre).concat(builtinChip ? [genre] : []) : undefined;
  return { chip, pools: Object.keys(pools).length ? pools : undefined };
}
export function withChip(p: LeadPools, all: readonly { id: string }[], genre: string, on: boolean, builtin: ReadonlySet<string>): LeadPools {
  const now = new Set(p.chip ?? builtin);
  if (on) now.add(genre); else now.delete(genre);
  return { ...p, chip: all.map((g) => g.id).filter((id) => now.has(id)) };
}

export function filterGenres(genres: readonly Genre[], q: string, family: string | null, onlyTuned: boolean): Genre[] {
  const s = q.trim().toLowerCase();
  return genres.filter((g) => (!family || g.family === family) && (!onlyTuned || isTuned(g.id)) && (!s || g.label.toLowerCase().includes(s) || g.id.includes(s) || g.family.toLowerCase().includes(s)));
}

export function LeadStudio({ open, onClose, onTune }: { open: boolean; onClose: () => void; onTune: (x: number, y: number) => void }) {
  const [, bump] = useState(0);
  const [q, setQ] = useState('');
  const [family, setFamily] = useState<string | null>(null);
  const [onlyTuned, setOnlyTuned] = useState(false);
  const [paste, setPaste] = useState('');
  const [msg, setMsg] = useState('');
  const catalog = useMemo(() => voiceCatalog(), []);
  const builtinChip = useMemo(() => new Set(['chiptune-keygen-tracker', 'hyperpop']), []);
  const commit = (p: LeadPools) => { applyPools(p); bump((n) => n + 1); };
  const cur = leadPools();
  const shown = filterGenres(ALL_GENRES, q, family, onlyTuned);
  const families = FAMILIES.filter((f) => ALL_GENRES.some((g) => g.family === f.label || g.family === f.id));
  const famKey = (f: { id: string; label: string }) => (ALL_GENRES.some((g) => g.family === f.label) ? f.label : f.id);
  const tunedCount = ALL_GENRES.filter((g) => isTuned(g.id)).length;
  const options = [{ value: '', label: 'Add a voice…' }, ...(Object.keys(ENGINE_LABEL) as LeadEngine[]).flatMap((e) => catalog.filter((v) => v.engine === e).map((v) => ({ value: v.id, label: `${ENGINE_LABEL[e].split(' ')[0]} · ${v.preset}` })))];

  const row = (g: Genre) => {
    const chip = isChipGenre(g.id), pool = poolFor(g);
    const setPool = (next: [string, number][]) => commit(withPool(cur, g.id, next));
    return (
      <div key={g.id} className="fm-sec" aria-label={g.label}>
        <div className="fm-comfort">
          <span className="fm-label">{g.label} {isTuned(g.id) && <Badge tone="info">tuned</Badge>}</span>
          <PillButton size="sm" className="fm-44" onClick={() => onTune(g.x, g.y)} aria-label={`Tune the radio to ${g.label} (moves the puck, you press play)`}>Tune here</PillButton>
        </div>
        <Toggle label="Chip genre: keeps pipip" description="pipip leads this genre, the notes exactly as before." checked={chip} onChange={(on) => commit(withChip(cur, ALL_GENRES, g.id, on, builtinChip))} />
        {!chip && (
          <>
            {pool.map(([id, n], i) => {
              const v = voiceFor(id);
              return (
                <div key={id} className="fm-stack">
                  <Slider label={v ? voiceName(v) : id} value={n} min={0} max={8} step={1} display={n === 0 ? 'off' : String(n)} onChange={(x) => setPool(pool.map((e, j) => (j === i ? [e[0], x] : e)))} />
                  <PillButton size="sm" className="fm-44" onClick={() => setPool(pool.filter((_, j) => j !== i))} aria-label={`Remove ${v ? voiceName(v) : id} from ${g.label}`}>Remove</PillButton>
                </div>
              );
            })}
            <Select<string> label={`Add a voice to ${g.label}`} layout="stack" wide value="" options={options} onChange={(id) => { if (id && !pool.some(([p]) => p === id)) setPool([...pool, [id, 3]]); }} />
            {pool.length === 0 && <span className="fm-kept-msg">Empty pool: pipip leads this genre.</span>}
          </>
        )}
        {isTuned(g.id) && <PillButton size="sm" className="fm-44" onClick={() => commit(withoutGenre(cur, g.id, builtinChip.has(g.id)))}>Back to built-in</PillButton>}
      </div>
    );
  };

  return (
    <Dialog open={open} onClose={onClose} title="Instrument pools" width={760} closeButton
      actions={<><PillButton size="sm" className="fm-44" onClick={() => { void navigator.clipboard?.writeText(poolsText(cur)); setMsg('Settings copied.'); }}>Copy settings</PillButton><PillButton size="sm" className="fm-44" onClick={() => { commit({}); setMsg('Back to the built-in pools.'); }} disabled={!tunedCount}>Reset all</PillButton><PillButton size="sm" className="fm-44" onClick={onClose}>Done</PillButton></>}>
      <div className="fm-stack">
        <p className="fm-kept-msg">Which voices lead each genre, and how often (the numbers are weights; a station's seed picks one, the same every time). Changes sound from the next phrase. Chip genres keep pipip. {tunedCount ? `${tunedCount} genre${tunedCount === 1 ? '' : 's'} tuned.` : 'Nothing tuned yet.'}</p>
        <SearchField label="Find a genre" value={q} onChange={setQ} placeholder="Find a genre or family" />
        <ChipRow>
          <Chip label="All" active={family === null} onClick={() => setFamily(null)} />
          {families.map((f) => <Chip key={f.id} label={f.label} active={family === famKey(f)} onClick={() => setFamily(family === famKey(f) ? null : famKey(f))} />)}
          <Chip label="Tuned" count={tunedCount} active={onlyTuned} onClick={() => setOnlyTuned(!onlyTuned)} />
        </ChipRow>
        {FAMILIES.map((f) => {
          const gs = shown.filter((g) => g.family === famKey(f));
          return gs.length ? <Collapsible key={f.id} title={f.label} meta={`${gs.length} genre${gs.length === 1 ? '' : 's'}`} defaultOpen={!!q || family !== null || onlyTuned}>{gs.map(row)}</Collapsible> : null;
        })}
        <Collapsible title="Paste settings" meta="from Copy settings">
          <div className="fm-stack">
            <TextField label="Settings JSON" value={paste} onChange={setPaste} placeholder='{"pools": {...}}' />
            <PillButton size="sm" className="fm-44" onClick={() => { try { commit(parsePools(paste)); setMsg('Settings applied.'); setPaste(''); } catch (e) { setMsg((e as Error).message); } }}>Apply</PillButton>
          </div>
        </Collapsible>
        <p className="fm-kept-msg" role="status" aria-live="polite">{msg}</p>
      </div>
    </Dialog>
  );
}
