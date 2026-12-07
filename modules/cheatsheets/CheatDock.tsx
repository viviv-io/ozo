// The cheat-sheet dock: one panel (left, right, bottom or floating; a tab, open or full) showing the sheet for this
// page or engine, or any sheet picked from the list. "?" (or ⌘/ where a page owns its keys) opens it; "Explain this
// knob" opens it on that knob. The Keyboard shortcuts sheet rebinds keys with conflict checks.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DockPanel, Kbd, Select, ShortcutRecorder, TextField, normalizeChord } from 'maia-ui';
import type { Registry } from '../shortcuts/registry';
import { SHEET_LIST, loadSheet, sheetForRoute } from './ozo';
import { filterSheet, type Sheet } from './sheet';
import { sheets } from './store';

export const useSheets = () => useSyncExternalStore(sheets.subscribe, sheets.get);

function Shortcuts({ reg }: { reg: Registry }) {
  useSyncExternalStore((f) => reg.subscribe(f), () => reg.version());
  const all = reg.conflicts().filter((c) => c.kind !== 'shadow');
  const own = reg.list((c) => !!c.run && !c.external && !c.fixed);
  return (
    <section className="sheet-sec" aria-label="Your keys">
      <h4>Your keys</h4>
      {own.map((c) => {
        const keys = reg.keysOf(c.id);
        return (
          <div key={c.id} className="sheet-bind">
            <span className="sheet-label">{c.label}</span>
            <ShortcutRecorder label={c.label} value={keys[0] ?? null} defaultValue={c.keys?.[0] ? normalizeChord(c.keys[0]) : null}
              check={(k) => { const f = reg.check(k, c.scope, c.id).filter((x) => x.kind !== 'shadow'); return f.length ? `Clashes: ${f.map((x) => x.reason).join('; ')}` : null; }}
              onChange={(k) => { if (c.keys?.[0] && k === normalizeChord(c.keys[0])) reg.reset(c.id); else reg.rebind(c.id, k ? [k] : null); }} />
          </div>
        );
      })}
      {all.length > 0 && <p className="sheet-warn">Overlaps: {all.map((c) => `${c.chord} (${c.reason})`).join(' · ')}</p>}
      <p className="sheet-faint">Saved in this browser only. Keys on a page that plays notes go to the notes first; use the ⌘ versions there.</p>
    </section>
  );
}

function SheetBody({ sheet, focus, reg }: { sheet: Sheet; focus: string | null; reg: Registry }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const el = box.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(focus)}"]`);
    el?.scrollIntoView({ block: 'center' }); el?.classList.add('sheet-hit');
    const t = setTimeout(() => el?.classList.remove('sheet-hit'), 2400);
    return () => clearTimeout(t);
  }, [focus, sheet]);
  const isKeys = sheet.id === 'shortcuts' || sheet.id.startsWith('page:');
  return (
    <div ref={box} className="sheet">
      {sheet.overview && <p className="sheet-over">{sheet.overview}</p>}
      {sheet.tips?.length ? <ul className="sheet-tips">{sheet.tips.map((t, i) => <li key={i}>{t}</li>)}</ul> : null}
      {sheet.recipes.length > 0 && (
        <section className="sheet-sec" aria-label="Try this">
          <h4>Try this</h4>
          {sheet.recipes.map((r, i) => (
            <div key={i} className="sheet-recipe">
              <strong>{r.title}</strong>
              <span className="sheet-set">{Object.entries(r.set).map(([k, v]) => `${sheet.groups.flatMap((g) => g.rows).find((x) => x.id === k)?.label ?? k} ${v}`).join(' · ')}</span>
              {r.listen && <small>{r.listen}</small>}
            </div>
          ))}
        </section>
      )}
      {sheet.groups.map((g) => (
        <section key={g.title} className="sheet-sec" aria-label={g.title}>
          <h4>{isKeys ? g.title.replace(/^page:/, '').replace(/^global$/, 'Everywhere') : g.title}</h4>
          <dl className="sheet-rows">
            {g.rows.map((r) => (
              <div key={r.id} className="sheet-row" data-row={r.id}>
                <dt>{r.label}{isKeys && r.range ? <span className="sheet-keys">{r.range.split('  ').slice(0, 6).map((k) => <Kbd key={k} chord={k} />)}{r.range.split('  ').length > 6 ? '…' : ''}</span> : null}</dt>
                <dd>
                  {r.words}
                  {!isKeys && <small className="sheet-range">Range {r.range}{r.sweet ? ` · sweet spot ${r.sweet}` : ''}{r.cc != null ? ` · CC ${r.cc}` : ''}</small>}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {!isKeys && sheet.shortcuts.length > 0 && (
        <section className="sheet-sec" aria-label="Keys">
          <h4>Keys</h4>
          <dl className="sheet-rows">{sheet.shortcuts.map((c) => <div key={c.id} className="sheet-row"><dt>{c.label}</dt><dd>{(c.keys ?? '').split('  ').filter(Boolean).slice(0, 4).map((k) => <Kbd key={k} chord={k} />)}</dd></div>)}</dl>
          <p className="sheet-faint">No MIDI CC map yet: right-click a knob and choose MIDI learn to map one.</p>
        </section>
      )}
      {sheet.id === 'shortcuts' && <Shortcuts reg={reg} />}
      {sheet.provenance && <p className="sheet-faint">Words drafted by {sheet.provenance.model} ({sheet.provenance.host}, {sheet.provenance.drafted}), every line checked against the engine’s ranges; {sheet.provenance.rejected.length} lines dropped. Rows marked by label come from ozo’s own word list.</p>}
    </div>
  );
}

export function CheatDock({ reg, path, sub }: { reg: Registry; path: string; sub: string }) {
  const st = useSheets();
  const auto = sheetForRoute(path, sub);
  const id = st.sheet ?? auto;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [q, setQ] = useState('');
  const v = useSyncExternalStore((f) => reg.subscribe(f), () => reg.version());
  useEffect(() => { if (!st.open) return; let live = true; void loadSheet(id, reg).then((s) => { if (live) setSheet(s); }); return () => { live = false; }; }, [id, st.open, v, reg]);
  const shown = useMemo(() => (sheet ? filterSheet(sheet, q) : null), [sheet, q]);
  if (!st.open) return null;
  const options = [{ value: '', label: `This page (${SHEET_LIST.find((x) => x.id === auto)?.title ?? 'Keyboard shortcuts'})` }, ...SHEET_LIST.map((x) => ({ value: x.id, label: `${x.group}: ${x.title}` }))];
  return (
    <DockPanel className="cheat-dock" title={sheet ? `Cheat sheet · ${sheet.title}` : 'Cheat sheet'} tabLabel="Cheat sheet ?"
      side={st.side} state={st.state} at={st.at} sides={['right', 'left', 'bottom', 'floating']}
      onSide={(side) => sheets.set({ side })} onState={(state) => sheets.set({ state })} onMove={(at) => sheets.set({ at })} onClose={() => sheets.set({ open: false })}>
      <div className="sheet-tools">
        <Select label="Sheet" layout="bare" wide value={st.sheet ?? ''} options={options} onChange={(x) => sheets.set({ sheet: x || null, focus: null })} />
        <TextField label="Find" value={q} onChange={setQ} placeholder="cutoff, attack, undo…" />
      </div>
      {shown ? <SheetBody sheet={shown} focus={st.focus} reg={reg} /> : <p className="sheet-faint">Loading…</p>}
    </DockPanel>
  );
}
