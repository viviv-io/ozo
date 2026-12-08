// ozo fm's landing page (/, 7 Dec 2026; the owner: "we should make one as the default landing page and offer 16 differnt
// stations with a glyph or design to make them each stand out"). Calm and music-first: a dimmed Holo look behind, the
// sixteen stations as tiles (glyph, name, what is on now, one Tune in tap), and a way into the free-wander player
// (/wander). No audio starts here: a tile opens its station's page, which tunes in on the shared clock.
// The look behind is ozo's own Holo, small and slow: a third of the resolution, at most 30 frames a second, held on
// one frame under Calm visuals or Performance mode, slowed right down under Reduce motion, and off on lite devices.
import { useEffect, useRef, useState } from 'react';
import { ComfortControls, LinkButton, Segmented, comfortState, subscribeComfort } from 'maia-ui';
import { list, originOf, Stage } from 'holo-arsenal';
import { StationList } from './StationList';
import { GLYPH_STYLES, saveGlyphStyle, savedGlyphStyle, type GlyphStyle } from 'maia-ui';
import { GLYPH_KEY } from './glyphs';
import { STATIONS } from './stations';

/** ozo's own looks (no third-party looks behind the home). */
const LOOKS = list().filter((d) => originOf(d)?.licence === 'original').map((d) => d.id);

/** The Holo look behind the home, dimmed by CSS. */
function HoloBackdrop({ lite }: { lite: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (lite || !ref.current || !LOOKS.length) return;
    let stage: Stage | null = null;
    try {
      stage = new Stage(ref.current, { scale: 0.33, pixelBudget: 500_000, look: { watermark: false }, manual: true });
      stage.show(LOOKS[Math.floor(Date.now() / 3_600_000) % LOOKS.length]!);
    } catch { return; } // no WebGL2: the dark ground alone
    let held = false, paused = false, raf = 0, last = 0;
    const comfort = () => { const s = comfortState(); stage?.setReduce(s.reduceMotion); paused = s.calm || s.performance; held = false; };
    comfort();
    const off = subscribeComfort(comfort);
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || now - last < 33) return;
      last = now;
      if (!paused || !held) { stage!.frame(now); held = paused; }
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); off(); stage?.dispose(); };
  }, [lite]);
  return <canvas ref={ref} className="fm-holo fm-home-holo" aria-hidden />;
}

export function StationsHome({ lite = false }: { lite?: boolean }) {
  const [style, setStyle] = useState<GlyphStyle>(() => savedGlyphStyle(GLYPH_KEY));
  const pick = (s: GlyphStyle) => { setStyle(s); saveGlyphStyle(GLYPH_KEY, s); };
  const synced = STATIONS.filter((s) => s.kind === 'synced').length;
  return (
    <main className="fm fm-home">
      <HoloBackdrop lite={lite} />
      <div className="fm-home-dim" aria-hidden />
      <div className="fm-home-body">
        <header className="fm-home-head">
          <div>
            <h1>ozo fm</h1>
            <p className="fm-line">Sixteen stations, always on. Pick one and tune in.</p>
          </div>
          <ComfortControls size="sm" />
        </header>
        <StationList style={style} />
        <footer className="fm-home-foot">
          <p className="fm-hint">{synced} synced stations are made live in your browser on a shared clock, so everyone hears the same stop and bar, offline too. The broadcast ones stream when they are on air.</p>
          <div className="fm-home-acts">
            <LinkButton href="/wander" variant="pill" size="sm" aria-label="Free wander: steer the music yourself on the genre map">Free wander</LinkButton>
            <Segmented<GlyphStyle> label="Station glyphs" value={style} options={GLYPH_STYLES.map((s) => ({ value: s.id, label: s.name }))} onChange={pick} />
          </div>
        </footer>
      </div>
    </main>
  );
}
