// ozo fm's broadcast station page (/live/<id>), behind the same PIN gate as every fm page. Plays the station's HLS:
// Safari natively; elsewhere our small MSE player (hlsAudio.ts), loaded only then. Off air (no playlist, a stale or
// ended one, offline, or a stream that fails) shows why and offers the nearest synced station.
import { useEffect, useRef, useState } from 'react';
import { ComfortControls, LinkButton, OnAirDot, PauseIcon, PillButton, PlayIcon, Slider } from 'maia-ui';
import { STATIONS, stationById } from './stations';
import { airWords, checkAir, type Air } from './live';
import { StationList } from './StationList';

const NATIVE = 'application/vnd.apple.mpegurl';

export function LivePage({ id }: { id: string }) {
  const st = stationById(id);
  const live = st?.kind === 'live' ? st : undefined;
  const near = stationById(live?.nearest ?? 'deep-and-dubby') ?? STATIONS[1]!;
  const audio = useRef<HTMLAudioElement>(null);
  const player = useRef<{ stop(): void } | null>(null);
  const [air, setAir] = useState<(Air & { url: string }) | null>(null);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [vol, setVol] = useState(0.8);

  useEffect(() => {
    if (!live) return;
    let on = true;
    const run = () => void checkAir(live.id).then((a) => { if (on) setAir(a); });
    run();
    const i = setInterval(run, 20_000);
    return () => { on = false; clearInterval(i); };
  }, [live?.id]);
  useEffect(() => () => player.current?.stop(), []);
  useEffect(() => { if (audio.current) audio.current.volume = vol; }, [vol]);

  const onAir = air?.state === 'on-air' && !err;
  // Gone off air while playing: stop (the page then offers the nearest synced station).
  useEffect(() => { if (playing && air && air.state !== 'on-air') stop(); }, [air?.state]);

  const stop = () => { player.current?.stop(); player.current = null; setPlaying(false); };
  const play = async () => {
    const el = audio.current;
    if (!el || !air || busy) return;
    setBusy(true); setErr('');
    try {
      if (el.canPlayType(NATIVE)) {
        el.src = air.url;
        player.current = { stop: () => { el.pause(); el.removeAttribute('src'); el.load(); } };
      } else {
        const { HlsAudio, canMse } = await import('./hlsAudio');
        if (!canMse()) throw new Error('this browser cannot play the stream');
        const h = new HlsAudio(el, air.url);
        h.onError = (why) => { setErr(why); stop(); };
        h.start();
        player.current = h;
      }
      el.volume = vol;
      await el.play();
      setPlaying(true);
    } catch (e) {
      // The player's own reason first (a failed stream stops play() too, which only says it was interrupted).
      setErr((was) => was || (e as Error).message);
      stop();
    } finally { setBusy(false); }
  };

  const title = live?.title ?? id;
  const words = !live ? 'No such station' : err ? `Off air: ${err}` : air ? airWords(air) : 'Checking…';
  return (
    <main className="fm fm-live">
      <section className="fm-live-card" aria-label={`ozo fm: ${title}`}>
        <header className="fm-head">
          <div>
            <p className="fm-line"><LinkButton href="/" variant="plain" aria-label="ozo fm home">ozo fm</LinkButton> · broadcast station</p>
            <h1>{title}</h1>
            {live && <p className="fm-line">{live.line}</p>}
          </div>
          <ComfortControls size="sm" />
        </header>
        <p className="fm-live-state" role="status" aria-live="polite"><OnAirDot state={onAir ? 'live' : 'off'} label={words} showLabel /></p>
        <audio ref={audio} onPause={() => setPlaying(false)} onPlay={() => setPlaying(true)} onError={() => { if (player.current) { setErr('the stream stopped'); stop(); } }} />
        {live && onAir && (
          <div className="fm-live-acts">
            <PillButton size="lg" wide pressed={playing} disabled={busy} onClick={() => (playing ? stop() : void play())} aria-label={playing ? `Stop ${title}` : `Listen to ${title}, live`}>
              {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}<span>{busy ? 'Tuning in…' : playing ? 'Stop' : 'Listen live'}</span>
            </PillButton>
            <Slider label="Volume" value={vol} min={0} max={1} step={0.01} defaultValue={0.8} display={`${Math.round(vol * 100)}%`} onChange={setVol} />
          </div>
        )}
        {(!live || !onAir) && (
          <div className="fm-live-acts">
            <p className="fm-hint">{live ? `${title} is off air right now. ${near.title} is always on: it is made in your browser, so it plays offline too.` : 'There is no broadcast station at this address.'}</p>
            <LinkButton href={`/s/${near.id}`} size="lg" aria-label={`Tune in to ${near.title} instead`}>Tune in to {near.title}</LinkButton>
          </div>
        )}
        <h2 className="fm-label">All stations</h2>
        <StationList current={onAir && playing ? id : undefined} />
      </section>
    </main>
  );
}
