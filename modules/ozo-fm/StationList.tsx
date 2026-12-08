// ozo fm's station grid: the sixteen stations as maia-ui StationTiles in a StationGrid, each with its glyph (glyphs.ts,
// drawn by GlyphMark), its name, what it plays, what is on now (synced: from the shared clock, no audio needed; live:
// on air or not) and one Tune in tap. The same grid is the home (StationsHome.tsx) and the Stations dialog in the
// player (StationsButton), so the two never differ (7 Dec 2026).
import { useEffect, useState, type CSSProperties } from 'react';
import { Dialog, GlyphMark, PillButton, StationGrid, StationTile } from 'maia-ui';
import { STATIONS, positionAt, stationSchedule, type StationDef } from './stations';
import { airWords, checkAir, type Air } from './live';
import { savedGlyphStyle, stationGlyph, type GlyphStyle } from './glyphs';

/** The clock, once a second (the tiles' now lines move with it). */
export function useClock(ms = 1000): number {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setT(Date.now()), ms); return () => clearInterval(i); }, [ms]);
  return t;
}

/** Broadcast stations' air state, checked now and every 30 s (offline counts as off air). */
export function useAir(ids: readonly string[], every = 30_000): Record<string, Air> {
  const [air, setAir] = useState<Record<string, Air>>({});
  const key = ids.join(',');
  useEffect(() => {
    let live = true;
    const run = () => { for (const id of ids) void checkAir(id).then((a) => { if (live) setAir((m) => ({ ...m, [id]: a })); }); };
    run();
    const i = setInterval(run, every);
    return () => { live = false; clearInterval(i); };
  }, [key, every]);
  return air;
}

export const stationHref = (s: StationDef): string => (s.kind === 'synced' ? `/s/${s.id}` : `/live/${s.id}`);

/** What a tile says is on now (synced: the stop and bar from the clock; live: on air or off, and where to go instead). */
export function tileNow(s: StationDef, now: number, air: Air | undefined): { state: 'synced' | 'live' | 'off'; stateLabel: string; now: string } {
  if (s.kind === 'synced') {
    const sc = stationSchedule(s.id)!, p = positionAt(sc, now);
    // a generated station: the song on the line and its section (its type shown, the cheap place for it)
    if (s.type === 'generated') return { state: 'synced', stateLabel: 'Generated · playing now', now: `${sc.title?.(p.loop) ?? ''} · ${p.slot.label.split(' · ')[0]}` };
    // The lead genre only (the player shows the whole blend): calm, and short enough for two columns on a phone.
    const lead = p.slot.label.split(' · ')[0]!.replace(/^\d+% /, '');
    return { state: 'synced', stateLabel: 'Playing now', now: `${lead} · bar ${p.bar} of ${p.slot.bars}` };
  }
  const on = air?.state === 'on-air';
  return {
    state: on ? 'live' : 'off', stateLabel: air ? airWords(air) : 'Checking',
    now: on ? 'Broadcasting now' : `Off air now · try ${STATIONS.find((x) => x.id === s.nearest)?.title ?? 'a synced station'}`,
  };
}

/** The glyph for a tile, in a style. `playing`: the reel style turns on the station playing here. */
export function StationGlyph({ id, index, style, size = 30, playing = false }: { id: string; index: number; style: GlyphStyle; size?: number; playing?: boolean }) {
  const g = stationGlyph(id, style, index);
  return g ? <GlyphMark parts={g.parts} look={g.look} tint={g.tint} ink={g.ink} grid={g.grid} size={size} spin={playing} detail={style === 'B' ? true : undefined} /> : null;
}

export function StationList({ current, style, onTune }: { current?: string; style?: GlyphStyle; onTune?: (s: StationDef) => void }) {
  const now = useClock();
  const air = useAir(STATIONS.filter((s) => s.kind === 'live').map((s) => s.id));
  const gs = style ?? savedGlyphStyle();
  return (
    <StationGrid label="Stations" className="fm-station-grid">
      {STATIONS.map((s, i) => {
        const t = tileNow(s, now, air[s.id]);
        const tones = stationGlyph(s.id, gs, i);
        return (
          <StationTile key={s.id} title={s.title} line={s.line} state={t.state} stateLabel={t.stateLabel} now={t.now}
            href={onTune ? undefined : stationHref(s)} onTune={onTune ? () => onTune(s) : undefined} current={current === s.id}
            glyph={<StationGlyph id={s.id} index={i} style={gs} playing={current === s.id} />}
            style={{ '--station-accent': tones?.tint, '--station-accent-2': tones?.ink } as CSSProperties} />
        );
      })}
    </StationGrid>
  );
}

/** One button ("Stations") that opens the grid in a dialog. */
export function StationsButton({ current, size = 'sm' }: { current?: string; size?: 'sm' | 'lg' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PillButton size={size} className="fm-stations-open" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="Stations: tune in to an ozo fm station">Stations</PillButton>
      <Dialog open={open} title="ozo fm stations" onClose={() => setOpen(false)} closeButton width={920}>
        {open && <StationList current={current} />}
        <p className="fm-hint">Synced stations are made in your browser on a shared clock, so everyone hears the same stop and bar, offline too. Broadcast stations stream live when they are on air. <a href="/">All stations</a> · <a href="/wander">Free wander</a></p>
      </Dialog>
    </>
  );
}
