// Levels for the meter: RMS and peak of a block, and of several engines summed (a layer).
export function blockLevel(buf: ArrayLike<number>): { rms: number; peak: number } {
  let ss = 0, pk = 0;
  for (let i = 0; i < buf.length; i++) { const x = buf[i]!; ss += x * x; const a = Math.abs(x); if (a > pk) pk = a; }
  return { rms: buf.length ? Math.sqrt(ss / buf.length) : 0, peak: pk };
}

/** Two engines' levels together: RMS adds as power, peaks as the larger (they are separate outputs). */
export function sumLevels(ls: readonly { rms: number; peak: number }[]): { rms: number; peak: number } {
  return { rms: Math.sqrt(ls.reduce((s, l) => s + l.rms * l.rms, 0)), peak: ls.reduce((m, l) => Math.max(m, l.peak), 0) };
}

const bufs = new WeakMap<AnalyserNode, Float32Array<ArrayBuffer>>();
/** The latest window of an analyser. */
export function analyserLevel(a: AnalyserNode): { rms: number; peak: number } {
  let b = bufs.get(a);
  if (!b || b.length !== a.fftSize) bufs.set(a, (b = new Float32Array(a.fftSize)));
  a.getFloatTimeDomainData(b);
  return blockLevel(b);
}
