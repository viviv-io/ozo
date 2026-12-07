// ozo fm's genre matrix: maia-ui's MapSpacePad (Map: the XYPad; Space: 3D, loaded only when Space is chosen) with
// where the listener has been (a soft glow per genre, per device), loved spots (the Liked moments, and on the dev
// server the taste record), the travelled path and kept moments as trails, and Explore: auto travel steered toward
// the nearest least-heard genre, through the genres between (the engine's own travel, so keeps stay exact). Meld:
// any genre to any other, directly (genreMeld.ts), with its plan in words (bars, tempo bridge, key, transition) and
// its progress; every genre is reachable from the To list, by Meld or by Go.
import { useEffect, useMemo, useRef, useState } from 'react';
import { MapSpacePad, PillButton, Progress, Select, Toggle, type Vec3 } from 'maia-ui';
import type { FmRadio, FmState } from './engine';
import { GENRES } from './genres';
import { genreById, meldWords, planMeld } from './genreMeld';
import { genresHeard, keptMark, listenAt, loadVisits, lovedGenres, nextUnheard, saveVisits, spacePoints, tasteWhat, zAt } from './genreSpace';
import type { Moment } from './moments';

/** Dev server only: the taste record's path (vite.fm.ts defines it when serving; the built page has no such name). */
declare const __FM_TASTE__: string | undefined;

const HOLO = ['#7cf3ff', '#a99bff', '#ff8fd6', '#ffd59a'] as const;

/** Every genre this build plays, by family, for the meld lists. */
const OPTIONS = [...GENRES].sort((a, b) => a.family.localeCompare(b.family) || a.label.localeCompare(b.label)).map((g) => ({ value: g.id, label: `${g.label} (${g.family})` }));

type Steerable = FmRadio & { setTravelTarget?: (x: number | null, y?: number) => void; travelLeft?: () => number | null };

export function GenreMap({ radio, state, moments, onState }: { radio: FmRadio; state: FmState; moments: readonly Moment[]; onState: () => void }) {
  const r = radio as Steerable;
  const [log, setLog] = useState(loadVisits);
  const [taste, setTaste] = useState<string[]>([]);
  const [trail, setTrail] = useState<Vec3[]>([]);
  const [explore, setExplore] = useState<{ id: string; label: string } | null>(null);
  const [zOver, setZOver] = useState<number | null>(null);
  // Where Explore last steered: if the engine's target moves (a playlist stop, its Stop, the listener), Explore steps aside.
  const aim = useRef<{ x: number; y: number } | null>(null);
  const puck = useRef(state.puck);
  puck.current = state.puck;

  // Listening time near each genre: once a second while playing, shared by the blend; saved every ten seconds.
  useEffect(() => {
    if (!state.playing) return;
    let n = 0;
    const t = setInterval(() => {
      const at = puck.current;
      setLog((l) => { const next = listenAt(l, at, 1); if (++n % 10 === 0) saveVisits(next); return next; });
      setTrail((tr) => {
        const p = { x: at.x, y: at.y, z: zAt(at) }, last = tr[tr.length - 1];
        return last && Math.hypot(last.x - p.x, last.y - p.y) < 0.004 ? tr : [...tr.slice(-180), p];
      });
    }, 1000);
    return () => { clearInterval(t); setLog((l) => { saveVisits(l); return l; }); };
  }, [state.playing]);

  // Dev server only: the taste record's ozo fm rows become loved spots (the public page never reads it).
  useEffect(() => {
    if (!__OZO_DEV__ || typeof __FM_TASTE__ !== 'string' || !__FM_TASTE__) return;
    fetch('/@fs' + __FM_TASTE__).then((res) => (res.ok ? res.text() : '')).then((csv) => setTaste(tasteWhat(csv))).catch(() => {});
  }, []);

  // Explore: when the puck reaches the target (or the listener takes over), pick the next least-heard genre.
  useEffect(() => {
    if (!explore) return;
    if (!state.travel) { aim.current = null; setExplore(null); return; }
    const left = r.travelLeft?.() ?? null;
    const a = aim.current;
    if (a && (left === null || Math.abs(left - Math.hypot(a.x - state.puck.x, a.y - state.puck.y)) > 0.01)) {
      aim.current = null; setExplore(null); return;
    }
    if (left !== null && left > 0.03) return;
    const next = nextUnheard(log, state.puck, [explore.id]);
    if (next && r.setTravelTarget) { r.setTravelTarget(next.x, next.y); aim.current = { x: next.x, y: next.y }; setExplore({ id: next.id, label: next.label }); }
  }, [state.puck.x, state.puck.y, state.travel]);

  const startExplore = () => {
    if (explore) { r.setTravelTarget?.(null); aim.current = null; setExplore(null); onState(); return; }
    const next = nextUnheard(log, state.puck);
    if (!next) return;
    if (r.setTravelTarget) { r.setTravelTarget(next.x, next.y); aim.current = { x: next.x, y: next.y }; }
    else radio.setTravel(true);
    setExplore({ id: next.id, label: next.label });
    onState();
  };

  // Meld: from the genre playing (or a chosen one) to any other.
  const leadId = GENRES.find((g) => g.label === state.genre)?.id ?? '';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(() => OPTIONS[0]!.value);
  const plan = useMemo(() => planMeld(from || leadId, to, from && from !== leadId ? undefined : state.tempo), [from, leadId, to, state.tempo]);
  const melding = state.melding;
  const name = (id: string) => genreById(id)?.label ?? id;
  const meld = () => {
    if (melding) radio.stopMeld();
    else if (plan) { radio.meldTo(plan.to.id, from && from !== leadId ? from : undefined); aim.current = null; setExplore(null); }
    onState();
  };
  const go = () => { const g = genreById(to); if (!g) return; radio.setPuck(g.x, g.y); aim.current = null; setExplore(null); onState(); };

  const loved = useMemo(() => lovedGenres(moments as Moment[], taste), [moments, taste]);
  const points = useMemo(() => spacePoints(log, loved), [Math.floor(Object.values(log).reduce((a, b) => a + b, 0) / 15), loved]);
  const kept = useMemo(() => moments.map(keptMark), [moments]);
  const heard = genresHeard(log);
  // The puck's height: the blend's energy, unless the listener moved it along z in Space.
  const z = zOver ?? zAt(state.puck);

  return (
    <>
      <MapSpacePad label="Genre matrix" storageKey="ozo.fm.genre-view" x={state.puck.x} y={state.puck.y} z={z} display={state.genre}
        points={points} trail={trail} kept={kept} palette={HOLO} starColor={HOLO[3]}
        xAxis={['slow', 'fast']} yAxis={['dark', 'bright']} zAxis={['calm', 'driving']} wAxis={['dry', 'airy']}
        onChange={(x, y, nz) => {
          const moved = Math.abs(x - state.puck.x) > 1e-4 || Math.abs(y - state.puck.y) > 1e-4;
          if (moved) { radio.setPuck(x, y); aim.current = null; setExplore(null); }
          setZOver(Math.abs(nz - zAt({ x, y })) > 0.01 ? nz : null);
          onState();
        }}
        footer={
          <div className="fm-explore">
            <PillButton size="sm" pressed={!!explore} onClick={startExplore} disabled={!state.playing}
              aria-label={explore ? 'Stop exploring' : 'Explore: travel toward the genres you have heard least'}>
              {explore ? 'Exploring' : 'Explore'}
            </PillButton>
            <span className="fm-explore-to" aria-live="polite">{explore ? `toward ${explore.label}` : ''}</span>
            <small className="fm-heard">{heard} of {GENRES.length} genres heard</small>
          </div>
        } />
      <Toggle label="Auto travel" description="The puck drifts across the map on its own, blending neighbours." checked={state.travel}
        onChange={(on) => { radio.setTravel(on); aim.current = null; setExplore(null); onState(); }} />
      <Select<string> label="Meld from" value={from} wide onChange={setFrom}
        options={[{ value: '', label: `Playing now${leadId ? ` (${name(leadId)})` : ''}` }, ...OPTIONS]} />
      <Select<string> label="Meld to" value={to} wide onChange={setTo} options={OPTIONS} />
      <p className="fm-hint" aria-live="polite">
        {plan ? `${plan.from.label} → ${plan.to.label}: ${meldWords(plan)}` : 'Pick a genre other than the one it melds from.'}
      </p>
      <div className="fm-explore">
        <PillButton size="sm" pressed={!!melding} disabled={!melding && !plan} onClick={meld}
          aria-label={melding ? 'Stop the meld here' : plan ? `Meld from ${plan.from.label} to ${plan.to.label}` : 'Meld'}>
          {melding ? 'Stop meld' : 'Meld'}
        </PillButton>
        <PillButton size="sm" onClick={go} aria-label={`Go straight to ${name(to)}`}>Go there</PillButton>
        <small className="fm-heard">{GENRES.length} genres, any two meld</small>
      </div>
      {melding && <Progress label={`Melding ${name(melding.from)} → ${name(melding.to)}`} value={melding.s} display={`${Math.round(melding.s * 100)}%`} />}
    </>
  );
}
