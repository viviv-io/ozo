// The demo loop the folof page plays its presets against: 8 bars at 124 BPM (kick, offbeat hats, a clap, a rolling
// bass, a soft pad), rendered once into a buffer with plain maths, played on the ozo bus as channel 'folof:demo', and
// mirrored onto the event bus note by note (tempo, notes, a motion-lane step per bar, a section change every 4 bars) so
// the note-driven presets have something to follow too. Original material, made here; no samples.
import { postEvent } from './events';
import type { AudioSource } from './feed';

export const DEMO_BPM = 124;
const BARS = 8;

interface Hit { beat: number; engine: string; pitch: number; vel: number; len: number }

function score(): Hit[] {
  const h: Hit[] = [];
  const bass = [36, 36, 43, 39, 36, 36, 41, 43];
  for (let bar = 0; bar < BARS; bar++) {
    for (let b = 0; b < 4; b++) h.push({ beat: bar * 4 + b, engine: 'kick', pitch: 36, vel: 1, len: 0.25 });
    for (let b = 0; b < 4; b++) h.push({ beat: bar * 4 + b + 0.5, engine: 'hat', pitch: 70, vel: 0.6, len: 0.1 });
    h.push({ beat: bar * 4 + 1, engine: 'clap', pitch: 50, vel: 0.8, len: 0.2 }, { beat: bar * 4 + 3, engine: 'clap', pitch: 50, vel: 0.8, len: 0.2 });
    for (let s = 0; s < 8; s++) if (s % 3 !== 2) h.push({ beat: bar * 4 + s * 0.5 + 0.25, engine: 'bass', pitch: bass[bar]! + (s === 5 ? 12 : 0), vel: 0.7 + (s % 2) * 0.2, len: 0.22 });
    if (bar % 2 === 0) h.push({ beat: bar * 4, engine: 'pad', pitch: 60 + (bar % 4 === 0 ? 0 : 3), vel: 0.5, len: 7.5 });
  }
  return h;
}

/** Render the loop to stereo samples. Deterministic. */
export function renderDemo(sr: number): Float32Array[] {
  const spb = 60 / DEMO_BPM, n = Math.round(sr * spb * 4 * BARS);
  const L = new Float32Array(n), R = new Float32Array(n);
  let seed = 7;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 4294967296) * 2 - 1; };
  const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
  for (const x of score()) {
    const s0 = Math.round(x.beat * spb * sr), len = Math.round(x.len * spb * sr) + Math.round(sr * 0.3);
    let ph = 0, ph2 = 0, lp = 0, hp = 0, last = 0;
    for (let i = 0; i < len && s0 + i < n; i++) {
      const t = i / sr; let v = 0, pan = 0;
      if (x.engine === 'kick') { ph += (45 + 110 * Math.exp(-t * 22)) / sr; v = Math.sin(2 * Math.PI * ph) * Math.exp(-t * 6) * 0.9; }
      else if (x.engine === 'hat') { const w = rnd(); hp = 0.7 * (hp + w - last); last = w; v = hp * Math.exp(-t * 55) * 0.22 * x.vel; pan = 0.3; }
      else if (x.engine === 'clap') { v = rnd() * Math.exp(-t * 16) * 0.32 * (t < 0.02 ? 0.6 + 0.4 * Math.sin(t * 900) : 1); pan = -0.1; }
      else if (x.engine === 'bass') {
        const f = hz(x.pitch); ph = (ph + f / sr) % 1; ph2 = (ph2 + (f * 1.006) / sr) % 1;
        const env = Math.min(1, t * 300) * Math.exp(-t * 5);
        const raw = (ph * 2 - 1) + (ph2 * 2 - 1); lp += (raw - lp) * (0.06 + 0.1 * Math.exp(-t * 12));
        v = Math.tanh(lp * 1.4) * 0.3 * env * x.vel;
      } else if (x.engine === 'pad') {
        const dur = x.len * spb, env = Math.min(1, t / 1.2) * Math.min(1, Math.max(0, (dur - t) / 1.5));
        for (const iv of [0, 7, 15, 19]) v += Math.sin(2 * Math.PI * hz(x.pitch + iv - 12) * t * (1 + iv * 0.0004)) * 0.035;
        v *= env; pan = Math.sin(t * 0.7) * 0.4;
      }
      L[s0 + i]! += v * (1 - pan); R[s0 + i]! += v * (1 + pan);
    }
  }
  return [L, R];
}

/** Post the loop's events for one pass starting at `start` (seconds on the AudioContext clock). */
export function postDemoEvents(start: number): void {
  const spb = 60 / DEMO_BPM;
  postEvent({ type: 'tempo', at: start, bpm: DEMO_BPM, anchor: start });
  for (const x of score()) {
    const at = start + x.beat * spb;
    postEvent({ type: 'note', at, engine: x.engine, pitch: x.pitch, velocity: x.vel, on: true });
    postEvent({ type: 'note', at: at + x.len * spb, engine: x.engine, pitch: x.pitch, velocity: 0, on: false });
  }
  for (let bar = 0; bar < BARS; bar++) postEvent({ type: 'motion', at: start + bar * 4 * spb, scene: bar % 4, colour: bar % 8, intensity: bar % 2 ? 0.5 : 1 });
  postEvent({ type: 'section', at: start, index: 0, name: 'Groove' });
  postEvent({ type: 'section', at: start + 16 * spb, index: 1, name: 'Lift' });
}

/** Play the loop on the ozo bus (channel 'folof:demo'). Starts from a click. Returns stop(). */
export async function playDemo(): Promise<{ stop(): void; clock(): number }> {
  const { routing } = await import('../bus');
  const r = routing(), ctx = r.ctx;
  await ctx.resume();
  const [L, R] = renderDemo(ctx.sampleRate);
  const buf = ctx.createBuffer(2, L!.length, ctx.sampleRate);
  buf.copyToChannel(L as Float32Array<ArrayBuffer>, 0); buf.copyToChannel(R as Float32Array<ArrayBuffer>, 1);
  const ch = r.channel('folof:demo', { name: 'folof demo loop' });
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
  src.connect(ch.input);
  const start = ctx.currentTime + 0.1, loopLen = buf.duration;
  src.start(start);
  let next = 0;
  const schedule = () => { while (start + next * loopLen < ctx.currentTime + loopLen) { postDemoEvents(start + next * loopLen); next++; } };
  schedule();
  const timer = setInterval(schedule, 1000);
  return {
    clock: () => ctx.currentTime,
    stop() { clearInterval(timer); try { src.stop(); } catch { /* stopped */ } src.disconnect(); ch.remove(); },
  };
}

/** The demo loop as signals without sound (design passes, thumbnails): band and wave envelopes from the same score,
 *  so the presets move as they would against the loop. `clock` in seconds. */
export function demoSource(clock: () => number): AudioSource {
  const spb = 60 / DEMO_BPM, loop = spb * 4 * BARS, hits = score();
  return {
    read(bands, wave) {
      const t = ((clock() % loop) + loop) % loop;
      const env = { kick: 0, bass: 0, clap: 0, hat: 0, pad: 0 } as Record<string, number>;
      for (const h of hits) {
        const s = h.beat * spb, d = t - s;
        if (d < 0 || d > h.len * spb + 0.4) continue;
        const k = h.engine === 'pad' ? Math.min(1, d / 1.2) * Math.max(0, 1 - Math.max(0, d - h.len * spb + 1.5) / 1.5) * 0.5
          : Math.exp(-d * (h.engine === 'kick' ? 7 : h.engine === 'hat' ? 40 : h.engine === 'clap' ? 14 : 5)) * h.vel;
        env[h.engine] = Math.max(env[h.engine]!, k);
      }
      for (let b = 0; b < bands.length; b++) {
        const v = (b < 7 ? env.kick! * (1 - b / 9) : 0) + (b >= 2 && b < 10 ? env.bass! * 0.8 : 0) + (b >= 9 && b < 20 ? env.clap! * 0.7 : 0)
          + (b >= 21 ? env.hat! * 0.75 : 0) + (b >= 11 && b < 25 ? env.pad! * 0.5 : 0);
        bands[b] = Math.min(1, v);
      }
      for (let i = 0; i < wave.length; i++) {
        const x = i / wave.length;
        wave[i] = Math.sin(x * 6.283 * 2) * env.kick! * 0.6 + Math.sin(x * 6.283 * 5) * env.bass! * 0.3 + Math.sin(x * 6.283 * 40) * (env.hat! + env.clap!) * 0.1;
      }
      return true;
    },
  };
}
