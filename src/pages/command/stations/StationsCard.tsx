// ozo fm's sixteen stations on the Streams page (#/command/streams): Tune in makes the stream play that station (on
// fm's shared clock, crossfading on a bar line), the one on air is highlighted, and Auto blend hands the steering to
// the stream's autopilot at once (modules/broadcast/autopilot.ts), which moves to a neighbouring station every few
// sections. Picking a station is a touch: you steer again. Built from ozo fm's own station list and glyphs and
// maia-ui's StationGrid and StationTile.
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { GlassCard, StationGrid, StationTile, Stepper, Toggle } from 'maia-ui';
import { steer, toast } from '../../../api';
import type { AutopilotSettings, Steering, Tuned } from '../../../../modules/broadcast/autopilot';
import { StationGlyph, useClock } from '../../../../modules/ozo-fm/StationList';
import { savedGlyphStyle, stationGlyph } from '../../../../modules/ozo-fm/glyphs';
import { STATIONS, type StationDef } from '../../../../modules/ozo-fm/stations';
import { autoLine, OWN_MIX, tileView } from './model';
import './stations.css';

interface View { settings: AutopilotSettings; steering: Steering; tuned: Tuned | null; now: number }
const hm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function StationsCard({ onAir }: { onAir: boolean }) {
  const [v, setV] = useState<View | null>(null);
  const now = useClock();
  const style = savedGlyphStyle();
  const load = useCallback(async () => { try { const r = await fetch('/api/broadcast/autopilot'); if (r.ok) setV(await r.json()); } catch { /* the station is starting */ } }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 2000); return () => clearInterval(t); }, [load]);
  const send = async (path: string, body: unknown) => { try { setV(await steer<View>(path, body)); } catch (e) { toast((e as Error).message, 'error'); } };
  const tune = (s: StationDef) => void send('/api/broadcast/station', { id: s.id === OWN_MIX ? null : s.id });
  const auto = v?.steering.who === 'autopilot';
  const setAuto = (on: boolean) => void (on ? send('/api/broadcast/autopilot/engage', {}) : send('/api/broadcast/autopilot/touch', { from: 'auto blend off' }));
  const tuned = v?.tuned?.id ?? null;
  return (
    <GlassCard variant="panel" className="sg-card">
      <div className="sg-head">
        <div>
          <h2>ozo fm stations</h2>
          <p className="dim">Tune in and the stream plays that station, crossfading on a bar line. {tuned ? <>On the stream now: <b>{STATIONS.find((s) => s.id === tuned)?.title ?? tuned}</b>{v?.tuned?.by === 'autopilot' ? ' (Auto blend picked it)' : ''}.</> : <>On the stream now: its own mix.</>}</p>
        </div>
        <div className="sg-auto">
          <Toggle label="Auto blend" description={v ? autoLine({ auto, on: v.settings.on, tuned, everyStops: v.settings.everyStops, takesOverAt: v.steering.takesOverAt, at: hm }) : 'Loading…'} checked={auto} onChange={setAuto} />
          <Stepper label="Move every" unit="sections" value={v?.settings.everyStops ?? 3} min={1} max={12} onChange={(everyStops) => void send('/api/broadcast/autopilot', { everyStops })} disabled={!v} />
        </div>
      </div>
      <StationGrid label="ozo fm stations">
        {STATIONS.map((s, i) => {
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
    </GlassCard>
  );
}
