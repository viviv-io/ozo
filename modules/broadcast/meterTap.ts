// Live strip meters for the Streams cockpit: linear RMS and peak 0..1 (maia-ui ChannelStrip), read from a
// silent AnalyserNode tapped off a gain. Pure helpers + a small Tap class the page owns.

export type Level = { rms: number; peak: number };

/** Time-domain → linear 0..1 (clamped). */
export function readLevel(an: AnalyserNode, buf: Float32Array<ArrayBuffer>): Level {
  an.getFloatTimeDomainData(buf);
  let sum = 0, pk = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]!);
    sum += a * a;
    if (a > pk) pk = a;
  }
  return { rms: Math.min(1, Math.sqrt(sum / buf.length)), peak: Math.min(1, pk) };
}

/** Keep the louder of two readings (pad/lead voices that share a strip id). */
export function louder(a: Level | undefined, b: Level): Level {
  if (!a) return b;
  return { rms: Math.max(a.rms, b.rms), peak: Math.max(a.peak, b.peak) };
}

/** One analyser on a node; never touches the audible path beyond a silent tap. */
export class MeterTap {
  readonly an: AnalyserNode;
  private buf: Float32Array<ArrayBuffer>;
  constructor(ctx: AudioContext, from: AudioNode, fftSize = 1024) {
    this.an = ctx.createAnalyser();
    this.an.fftSize = fftSize;
    this.an.smoothingTimeConstant = 0.4;
    this.buf = new Float32Array(this.an.fftSize);
    from.connect(this.an);
  }
  read(): Level { return readLevel(this.an, this.buf); }
  dispose(): void { try { this.an.disconnect(); } catch { /* gone */ } }
}

/** Drop bad entries; keep only finite 0..1 rms/peak. Empty object means the page is up but quiet. */
export function cleanMeters(raw: unknown): Record<string, Level> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, Level> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const r = (v as { rms?: unknown }).rms, p = (v as { peak?: unknown }).peak;
    if (typeof r !== 'number' || typeof p !== 'number' || !Number.isFinite(r) || !Number.isFinite(p)) continue;
    out[id] = { rms: Math.max(0, Math.min(1, r)), peak: Math.max(0, Math.min(1, p)) };
  }
  return out;
}
