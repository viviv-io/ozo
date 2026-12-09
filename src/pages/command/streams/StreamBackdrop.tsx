// starfield's background, in step with the stream (8 Dec 2026, the owner: "lets have starfields shader behind the scenes
// be in sync with the stream and its music no overlays obviously"). On the Streams page the sky gives way to the
// stream's own picture, without its overlays: the Holo look it shows now (melding when it changes) and, when it has
// one, its folof layer on top, both moved by the stream's live sound (the engines' meter levels the stream page sends
// the cockpit: the bass engines drive the lows, the pads the middle, the leads and textures the highs, a drum hit
// pulses). This window can't hear the stream, so the meters are its ears. Light on the GPU (the same Mac encodes the
// stream): half resolution, 30 frames a second at most, nothing while the tab is hidden; Reduce Motion slows it.
import { useEffect, useRef } from 'react';
import { Stage, get } from 'holo-arsenal';
import { presetById, presetGraph } from '../../../../modules/folof/presets';
import { FolofPlayer } from '../../../../modules/folof/player';
import type { AudioSource } from '../../../../modules/folof/feed';
import type { Meters } from './useSound';

const LOW = ['wubuw', 'tumut', 'breaks'], MID = ['humuh', 'wawaw', 'tabat', 'atmosphere', 'murum', 'generate'], HIGH = ['pipip', 'ziriz', 'sasas', 'vovov', 'kekek'];
const peakOf = (m: Meters | null, ids: string[]) => Math.min(1, Math.max(0, ...ids.map((id) => m?.[id]?.peak ?? 0)) * 1.6);
const rmsOf = (m: Meters | null, ids: string[]) => Math.min(1, ids.reduce((a, id) => a + (m?.[id]?.rms ?? 0), 0) * 2.2);

/** The stream's meters as a folof audio source: band envelopes from the engine groups. */
function meterSource(read: () => Meters | null): AudioSource {
  return {
    read(bands, wave) {
      const m = read(); if (!m) return false;
      const lo = peakOf(m, LOW), mid = rmsOf(m, MID), hi = peakOf(m, HIGH);
      for (let b = 0; b < bands.length; b++) bands[b] = Math.min(1, b < 8 ? lo * (1 - b / 12) : b < 20 ? mid : hi * 0.9);
      for (let i = 0; i < wave.length; i++) wave[i] = Math.sin((i / wave.length) * 12.566) * lo * 0.5 + Math.sin((i / wave.length) * 125.66) * hi * 0.15;
      return true;
    },
  };
}

export function StreamBackdrop({ look, folof, meters }: { look: string | null; folof: string | null; meters: Meters | null }) {
  const holo = useRef<HTMLDivElement>(null);
  const fo = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const m = useRef(meters); m.current = meters;
  const want = useRef(look); want.current = look;

  // the sky steps aside while this runs
  useEffect(() => { document.documentElement.classList.add('stream-backdrop-on'); return () => document.documentElement.classList.remove('stream-backdrop-on'); }, []);

  // Holo: one stage for the page's life, fed by the meters
  useEffect(() => {
    // a canvas of its own per run (a context let go can't be had back from the same canvas)
    const host = holo.current; if (!host) return;
    const cv = document.createElement('canvas'); cv.className = 'stream-backdrop-holo'; host.appendChild(cv);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let st: Stage;
    try { st = new Stage(cv, { manual: true, scale: 0.5, veil: 0.35, calm: 1, reduce }); } catch { cv.remove(); return; } // no WebGL2: the sky stays hidden, the page plain
    stage.current = st;
    if (want.current && get(want.current)) st.show(want.current);
    let raf = 0, last = 0, prevLo = 0, dead = false;
    const loop = (now: number) => {
      if (dead) return;
      raf = requestAnimationFrame(loop);
      if (document.hidden || now - last < 33) return;
      last = now;
      try {
        const x = m.current;
        const lo = peakOf(x, LOW), mid = rmsOf(x, MID), hi = peakOf(x, HIGH);
        st.bus.setSignal({ rms: Math.min(1, (lo + mid + hi) / 2), sub: lo, low: lo, mid, high: hi, centroid: 0.3 + hi * 0.5, playing: !!x });
        if (lo - prevLo > 0.25) st.bus.pulse(Math.min(1, lo));
        prevLo = lo;
        st.frame(now);
      } catch { dead = true; } // lost WebGL / GPU: leave the page up, stop the backdrop loop
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); const gl = st.gl; st.dispose(); try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* gone */ } cv.remove(); stage.current = null; };
  }, []);

  // the look: meld to the stream's when it changes
  useEffect(() => {
    const st = stage.current; if (!st || !look || !get(look)) return;
    const s = st.state;
    if (s.a === look && !s.morph) return;
    if (s.a) st.morphTo(look, 2, 'Dust'); else st.show(look);
  }, [look]);

  // folof: its own canvas per preset (a context let go can't be had back from the same canvas)
  useEffect(() => {
    const host = fo.current, g = folof ? presetGraph(folof) : null;
    if (!host || !folof || !g) return;
    const cv = document.createElement('canvas'); cv.className = 'stream-backdrop-folof'; host.appendChild(cv);
    let p: FolofPlayer;
    try { p = new FolofPlayer(cv, { graph: g, strength: presetById(folof)?.strength ?? 0.7, scale: 0.5, source: meterSource(() => m.current) }); } catch { cv.remove(); return; }
    p.start();
    return () => { const gl = cv.getContext('webgl2') as WebGL2RenderingContext | null; p.dispose(); try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* gone */ } cv.remove(); };
  }, [folof]);

  return (
    <div className="stream-backdrop" aria-hidden="true">
      <div ref={holo} className="stream-backdrop-fo" />
      <div ref={fo} className="stream-backdrop-fo" />
    </div>
  );
}
