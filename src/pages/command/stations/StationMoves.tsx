// Auto blend's moves, under the owner's full control (8 Dec 2026, "move every 12 sections isn't enough, I should be able
// to have full control"): move by sections or minutes, any amount (a field plus quick picks); Previous, Next now and Hold
// here; which stations it may visit (with their glyphs) and how long each one holds (×2 stays twice as long); the order
// (a neighbour walk, shuffle, or a running order dragged into place, maia-ui ReorderList) and how far one move may jump.
// Every change goes to the autopilot's settings (POST /api/broadcast/autopilot); Next and Previous to /next and /prev.
// Until the server keeps these fields it says so, and the moves stay as they are on this page.
import { useEffect, useState } from 'react';
import { Checkbox, Chip, ChipRow, Collapsible, NumberField, PillButton, ReorderList, Segmented, Select } from 'maia-ui';
import { toast } from '../../../api';
import { StationGlyph } from '../../../../modules/ozo-fm/StationList';
import { savedGlyphStyle } from '../../../../modules/ozo-fm/glyphs';
import { STATIONS } from '../../../../modules/ozo-fm/stations';
import { DWELLS, movesLine, QUICK_EVERY, readMoves, runningOrder, type MovePlan } from './model';

const SYNCED = STATIONS.filter((s) => s.kind === 'synced');
const titleOf = (id: string) => STATIONS.find((s) => s.id === id)?.title ?? id;
const indexOf = (id: string) => STATIONS.findIndex((s) => s.id === id);

async function postJson(path: string, body: unknown): Promise<{ ok: boolean; status: number; json: unknown }> {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) };
  } catch { return { ok: false, status: 0, json: null }; }
}

export function StationMoves({ settings, onView }: { settings: unknown; onView: (v: unknown) => void }) {
  const server = readMoves(settings);
  const [plan, setPlan] = useState<MovePlan>(server);
  const known = server.known;
  // follow the server once it keeps the plan; until then, what was set here stays on screen
  useEffect(() => { if (known) setPlan(readMoves(settings)); }, [known, JSON.stringify(settings)]); // eslint-disable-line react-hooks/exhaustive-deps
  const style = savedGlyphStyle();
  const set = async (patch: Partial<MovePlan>) => {
    setPlan((p) => ({ ...p, ...patch }));
    const r = await postJson('/api/broadcast/autopilot', { ...patch, ...(patch.every !== undefined && (patch.moveBy ?? plan.moveBy) === 'sections' ? { everyStops: Math.round(patch.every) } : {}) });
    if (r.ok && r.json) onView(r.json); else if (!r.ok) toast("The autopilot didn't take that (is the station running?)", 'error');
  };
  const step = async (dir: 'next' | 'prev') => {
    const r = await postJson(`/api/broadcast/autopilot/${dir}`, {});
    if (r.ok) { if (r.json) onView(r.json); toast(dir === 'next' ? 'Moving to the next station on the next bar' : 'Back to the station before'); }
    else toast(r.status === 404 ? `${dir === 'next' ? 'Next' : 'Previous'} isn't on this server yet` : "The autopilot isn't answering", 'error');
  };
  const pool = plan.pool.length ? plan.pool : SYNCED.map((s) => s.id);
  const inPool = new Set(pool);
  const togglePool = (id: string, on: boolean) => {
    const next = on ? [...pool, id] : pool.filter((x) => x !== id);
    void set({ pool: next.length === SYNCED.length ? [] : next });
  };
  const order = runningOrder(plan.custom, pool);
  return (
    <div className="sg-moves">
      {!known && <p className="ck-offline" role="status">This server doesn't keep these move settings yet: they show here and are sent, and take hold once it does.</p>}
      <div className="sg-moves-row">
        <PillButton onClick={() => void step('prev')}>Previous</PillButton>
        <PillButton onClick={() => void step('next')}>Next now</PillButton>
        <PillButton pressed={plan.hold} onClick={() => void set({ hold: !plan.hold })} title="Stay on the station playing now until you release it">{plan.hold ? 'Held here · release' : 'Hold here'}</PillButton>
      </div>
      <div className="sg-moves-row">
        <Segmented label="Move by" showLabel value={plan.moveBy} options={[{ value: 'sections', label: 'Sections' }, { value: 'minutes', label: 'Minutes' }]} onChange={(moveBy) => void set({ moveBy })} />
        <NumberField label={`Every (${plan.moveBy})`} value={plan.every} min={plan.moveBy === 'minutes' ? 0.5 : 1} step={plan.moveBy === 'minutes' ? 0.5 : 1} onChange={(every) => { if (every > 0) void set({ every }); }} />
      </div>
      <ChipRow>{QUICK_EVERY.map((n) => <Chip key={n} label={`${n} ${plan.moveBy === 'minutes' ? 'min' : 'sections'}`} active={plan.every === n} onClick={() => void set({ every: n })} />)}</ChipRow>
      <div className="sg-moves-row">
        <Segmented label="Order" showLabel value={plan.order} options={[{ value: 'neighbour', label: 'Neighbour walk' }, { value: 'shuffle', label: 'Shuffle' }, { value: 'custom', label: 'My order' }]} onChange={(o) => void set({ order: o, ...(o === 'custom' && !plan.custom.length ? { custom: order } : {}) })} />
        <Segmented label="A move may jump" showLabel value={plan.jump} options={[{ value: 'neighbour', label: 'To a neighbour' }, { value: 'anywhere', label: 'Anywhere' }]} onChange={(jump) => void set({ jump })} />
      </div>
      {plan.order === 'custom' && (
        <Collapsible title="Running order" meta={`${order.length} stations · drag, or Alt+arrows`} storageKey="ozo.streams.cockpit.runningOrder" defaultOpen>
          <ReorderList label="Running order" ids={order} nameOf={titleOf} onReorder={(custom) => void set({ custom })}
            render={(id) => <span className="sg-move-row"><StationGlyph id={id} index={indexOf(id)} style={style} size={20} /> {titleOf(id)}</span>} />
        </Collapsible>
      )}
      <Collapsible title="Stations it may visit" meta={`${pool.length} of ${SYNCED.length}${Object.keys(plan.dwell).length ? ` · ${Object.keys(plan.dwell).length} with their own stay` : ''}`} storageKey="ozo.streams.cockpit.pool">
        <ul className="sg-pool">
          {SYNCED.map((s) => (
            <li key={s.id}>
              <StationGlyph id={s.id} index={indexOf(s.id)} style={style} size={22} />
              <Checkbox label={s.title} checked={inPool.has(s.id)} onChange={(c) => togglePool(s.id, c)} disabled={inPool.has(s.id) && pool.length === 1} />
              <Select label={`${s.title} stay`} value={String(plan.dwell[s.id] ?? 1)} options={DWELLS.map((d) => ({ value: String(d), label: `×${d}` }))}
                onChange={(v) => { const d = { ...plan.dwell }; if (Number(v) === 1) delete d[s.id]; else d[s.id] = Number(v); void set({ dwell: d }); }} />
            </li>
          ))}
        </ul>
      </Collapsible>
      <p className="dim sg-moves-line">{movesLine(plan, SYNCED.length)}</p>
    </div>
  );
}
