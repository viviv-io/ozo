// ozo fm's eighteen stations on the Streams page (#/command/streams): Tune in makes the stream play that station (on
// fm's shared clock, crossfading on a bar line), the one on air is highlighted, and Auto blend hands the steering to
// the stream's autopilot at once (modules/broadcast/autopilot.ts), which moves to a neighbouring station every few
// sections. Picking a station is a touch: you steer again. Built from ozo fm's own station list and glyphs and
// maia-ui's StationGrid and StationTile.
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Collapsible, GlassCard, StationGrid, StationTile, Toggle } from 'maia-ui';
import { post, toast } from '../../../api';
import type { AutopilotSettings, Steering, Tuned } from '../../../../modules/broadcast/autopilot';
import { StationGlyph, useClock } from '../../../../modules/ozo-fm/StationList';
import { savedGlyphStyle, stationGlyph } from '../../../../modules/ozo-fm/glyphs';
import { STATIONS, type StationDef } from '../../../../modules/ozo-fm/stations';
import { autoLine, movesLine, OWN_MIX, readMoves, tileView } from './model';
import { StationMoves } from './StationMoves';
import './stations.css';
import { CockpitSection } from '../streams/Section';
import { stationsSummary } from '../streams/cockpit';
import { filterByQuery } from '../streams/filterQuery';
import { PickerFilter } from '../streams/PickerFilter';

interface View { settings: AutopilotSettings; steering: Steering; tuned: Tuned | null; now: number }
const hm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** `section`: drawn as the Streams cockpit's folded Stations section (its summary in the fold's line). */
export default function StationsCard({ onAir, section = false }: { onAir: boolean; section?: boolean }) {
  const [v, setV] = useState<View | null>(null);
  const [q, setQ] = useState('');
  const now = useClock();
  const style = savedGlyphStyle();
  const load = useCallback(async () => { try { const r = await fetch('/api/broadcast/autopilot'); if (r.ok) setV(await r.json()); } catch { /* the station is starting */ } }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 2000); return () => clearInterval(t); }, [load]);
  const send = async (path: string, body: unknown) => { try { setV(await post<View>(path, body)); } catch (e) { toast((e as Error).message, 'error'); } };
  const tune = (s: StationDef) => void send('/api/broadcast/station', { id: s.id === OWN_MIX ? null : s.id });
  const auto = v?.steering.who === 'autopilot';
  const setAuto = (on: boolean) => void (on ? send('/api/broadcast/autopilot/engage', {}) : send('/api/broadcast/autopilot/touch', { from: 'auto blend off' }));
  const tuned = v?.tuned?.id ?? null;
  const tunedTitle = tuned ? STATIONS.find((s) => s.id === tuned)?.title ?? tuned : null;
  const found = useMemo(() => filterByQuery(STATIONS, q, (s) => `${s.title} ${s.id} ${s.line} ${s.kind}`), [q]);
  return (
    <Shell section={section} meta={stationsSummary(STATIONS.length, tunedTitle, Boolean(auto))}>
      <div className="sg-head">
        <div>
          {!section && <h2>ozo fm stations</h2>}
          <p className="dim">Tune in and the stream plays that station, crossfading on a bar line. {tuned ? <>On the stream now: <b>{STATIONS.find((s) => s.id === tuned)?.title ?? tuned}</b>{v?.tuned?.by === 'autopilot' ? ' (Auto blend picked it)' : ''}.</> : <>On the stream now: its own mix.</>}</p>
        </div>
        <div className="sg-auto">
          <Toggle label="Auto blend" description={v ? autoLine({ auto, on: v.settings.on, tuned, everyStops: v.settings.everyStops, takesOverAt: v.steering.takesOverAt, at: hm }) : 'Loading…'} checked={auto} onChange={setAuto} />
        </div>
      </div>
      {v && <Collapsible title="Auto blend moves" meta={movesLine(readMoves(v.settings), STATIONS.filter((s) => s.kind === 'synced').length)} storageKey="ozo.streams.cockpit.moves" defaultOpen={section}>
        <StationMoves settings={v.settings} onView={(x) => { if (x && typeof x === 'object' && 'settings' in x) setV(x as View); }} />
      </Collapsible>}
      <PickerFilter label="Find a station" placeholder={`Find a station (${STATIONS.length})`} value={q} onChange={setQ} shown={found.length} total={STATIONS.length} noun="station" />
      <StationGrid label="ozo fm stations">
        {found.map((s) => {
          const i = STATIONS.indexOf(s);
          const t = tileView(s, now, tuned, onAir), tones = stationGlyph(s.id, style, i);
          return (
            <StationTile key={s.id} title={s.title} line={s.line} state={t.state} stateLabel={t.stateLabel} now={t.now} current={t.current}
              tuneLabel={t.tunable ? 'Tune in' : 'Not here'}
              onTune={() => (t.current ? undefined : t.tunable ? tune(s) : toast(`${s.title} plays on a stream of its own.`))}
              glyph={<StationGlyph id={s.id} index={i} style={style} playing={t.current} />}
              style={{ '--station-accent': tones?.tint, '--station-accent-2': tones?.ink } as CSSProperties} />
          );
        })}
      </StationGrid>
    </Shell>
  );
}

/** The card, or (on the Streams cockpit) its folded section with the summary in the fold's line. */
function Shell({ section, meta, children }: { section: boolean; meta: string; children: ReactNode }) {
  return section
    ? <CockpitSection id="stations" title="Stations" meta={meta}><div className="sg-card ck-bare">{children}</div></CockpitSection>
    : <GlassCard variant="panel" className="sg-card">{children}</GlassCard>;
}
