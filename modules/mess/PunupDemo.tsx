// punup's standalone page: a two-bar test loop drawn in code (kick, hats, a bass line, 120 BPM) on a bus channel, the
// loop's clock as punup's transport, and punup as a pop in this page's own DockDeck. Audio starts on Play.
import { useEffect, useState } from 'react';
import { DockDeck, PillButton, PrimaryButton, dockDeck } from 'maia-ui';
import { routing } from '../bus';
import { BusCapture } from '../capture/BusCapture';
import { PUNUP_ID, PunupPop } from './Panel';
import { punup } from './store';

const BPM = 120;
const DECK = 'ozo.dock.punup-demo';

/** Two bars at 120 BPM: four-on-the-floor kick, off-beat hats, a saw bass on 16ths. Plain maths, no samples. */
function testLoop(ctx: BaseAudioContext): AudioBuffer {
  const sr = ctx.sampleRate, beat = (60 / BPM) * sr, n = Math.round(beat * 8);
  const buf = ctx.createBuffer(2, n, sr);
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  let seed = 3;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296 * 2 - 1; };
  const bass = [33, 33, 45, 33, 36, 33, 43, 33, 31, 31, 43, 31, 36, 38, 40, 43];
  for (let i = 0; i < n; i++) {
    const b = i / beat, ph = b % 1, t = ph * (60 / BPM);
    let x = 0;
    x += 0.7 * Math.sin(2 * Math.PI * (50 * t + 120 * (1 - Math.exp(-t * 30)) / 30)) * Math.exp(-t * 9); // kick
    const hp = (b + 0.5) % 1; x += 0.12 * rnd() * Math.exp(-hp * (60 / BPM) * 60); // hat on the off-beat
    const s16 = Math.floor(b * 4) % 16, tt = ((b * 4) % 1) * (15 / BPM);
    const f = 440 * 2 ** ((bass[s16]! - 69) / 12);
    const saw = 2 * ((i * f / sr) % 1) - 1;
    x += 0.22 * saw * Math.exp(-tt * 6);
    L[i] = x * 0.6; R[i] = x * 0.6;
  }
  // Fade the loop's last 2 ms so its seam never clicks.
  for (let i = 0; i < 96; i++) { const g = i / 96; L[n - 1 - i]! *= g; R[n - 1 - i]! *= g; }
  return buf;
}

export function Demo() {
  const [playing, setPlaying] = useState(false);
  useEffect(() => { dockDeck(DECK).open(PUNUP_ID); }, []);
  useEffect(() => {
    if (!playing) return;
    const r = routing();
    const ctx = r.ctx as AudioContext;
    void ctx.resume();
    const ch = r.channel('demo:loop', { name: 'Test loop' });
    const src = ctx.createBufferSource();
    src.buffer = testLoop(ctx); src.loop = true;
    src.connect(ch.input);
    const t0 = ctx.currentTime + 0.05;
    src.start(t0);
    const off = punup.setTransport('demo', () => ({ running: true, bpm: BPM, beat: Math.max(0, (ctx.currentTime - t0) * (BPM / 60)) }));
    punup.attach('master');
    (globalThis as { __punupDemo?: unknown }).__punupDemo = { ctx, t0, bpm: BPM };
    return () => { off(); try { src.stop(); } catch { /* stopped */ } src.disconnect(); ch.remove(); };
  }, [playing]);
  return (
    <DockDeck page="demo" storageKey={DECK}>
      <main style={{ padding: 24, maxWidth: 760 }}>
        <h1 style={{ margin: '0 0 6px' }}>punup</h1>
        <p style={{ color: 'var(--ink-dim)', margin: '0 0 16px' }}>Performance FX on whatever is playing. A test loop plays here on the bus master; punup sits on the master in the pop below. Keys 1 to = punch in, Shift with 9, 0, - and = for the rest of the tape lane, Shift+Backspace is back to dry.</p>
        <div style={{ display: 'flex', gap: 10 }}>
          {playing ? <PillButton onClick={() => setPlaying(false)}>Stop the loop</PillButton> : <PrimaryButton onClick={() => setPlaying(true)}>Play the test loop</PrimaryButton>}
          <PillButton onClick={() => dockDeck(DECK).toggle(PUNUP_ID)}>Show or hide the punup pop</PillButton>
        </div>
        <BusCapture />
      </main>
      <PunupPop path="/demo" />
    </DockDeck>
  );
}
