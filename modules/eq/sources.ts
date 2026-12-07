// Demo sources for beleb's standalone page, rendered once into AudioBuffers (our own code, no samples): pink noise,
// and a 174 BPM drum-and-bass loop with its kick on its own buffer so the kick can key the EQ's sidechain.

/** Pink noise (Paul Kellet's well-known economy filter on white noise), seeded, `seconds` long, stereo. */
export function pinkNoise(sr: number, seconds = 4, seed = 7): Float32Array[] {
  const n = Math.round(sr * seconds), out = [new Float32Array(n), new Float32Array(n)];
  let x = seed;
  const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) / 4294967296) * 2 - 1; };
  for (const ch of out) {
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < n; i++) {
      const w = rnd();
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      ch[i] = (b0 + b1 + b2 + w * 0.1848) * 0.11;
    }
  }
  // Loop seam: a 20 ms crossfade of the tail into the head.
  const f = Math.round(sr * 0.02);
  for (const ch of out) for (let i = 0; i < f; i++) { const t = i / f; ch[i] = ch[i]! * t + ch[n - f + i]! * (1 - t); }
  return out;
}

/** One bar-pair loop: kick, snare, hats and a reese-ish bass. Returns the full mix and the kick alone. */
export function dnbLoop(sr: number, bpm = 174): { mix: Float32Array[]; kick: Float32Array[] } {
  const beat = 60 / bpm, bars = 2, n = Math.round(sr * beat * 4 * bars);
  const mix = [new Float32Array(n), new Float32Array(n)], kick = [new Float32Array(n), new Float32Array(n)];
  let x = 99;
  const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) / 4294967296) * 2 - 1; };
  const add = (bufs: Float32Array[], at: number, len: number, f: (t: number, i: number) => number, pan = 0) => {
    const s = Math.round(at * sr), m = Math.min(n - s, Math.round(len * sr));
    for (let i = 0; i < m; i++) { const v = f(i / sr, i); bufs[0]![s + i] = bufs[0]![s + i]! + v * (1 - pan); bufs[1]![s + i] = bufs[1]![s + i]! + v * (1 + pan); }
  };
  const kickAt = [0, 2.5, 4, 6.75], snareAt = [1, 3, 5, 7];
  const kickF = (t: number) => { const ph = 2 * Math.PI * (45 * t + (110 / 18) * (1 - Math.exp(-18 * t))); return Math.sin(ph) * Math.exp(-t * 7) * 0.9; };
  for (const b of kickAt) { add(mix, b * beat, 0.45, kickF); add(kick, b * beat, 0.45, kickF); }
  for (const b of snareAt) add(mix, b * beat, 0.3, (t) => (0.5 * rnd() * Math.exp(-t * 18) + 0.35 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 30)));
  let hp = 0, last = 0;
  for (let k = 0; k < 8 * bars * 2; k++) add(mix, (k * beat) / 4, 0.05, (t) => { const w = rnd(); hp = 0.6 * (hp + w - last); last = w; return hp * 0.18 * Math.exp(-t * 60) * (k % 4 === 2 ? 1.6 : 1); }, k % 2 ? 0.3 : -0.3);
  // Bass: two detuned saws through a soft clip, one note per half bar.
  const notes = [43.65, 43.65, 51.91, 38.89];
  for (let k = 0; k < 4; k++) {
    const f0 = notes[k]!;
    let p1 = 0, p2 = 0;
    add(mix, k * beat * 2, beat * 2, (t) => {
      p1 = (p1 + f0 / sr) % 1; p2 = (p2 + (f0 * 1.007) / sr) % 1;
      const env = Math.min(1, t * 200) * Math.min(1, (beat * 2 - t) * 60);
      return Math.tanh(1.6 * ((p1 * 2 - 1) + (p2 * 2 - 1))) * 0.28 * env;
    });
  }
  return { mix, kick };
}
