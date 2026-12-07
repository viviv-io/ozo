// Alerts on the dashboard, worked out from the station's status. Pure (tested).
export interface Alert { id: string; level: 'warn' | 'error' | 'info'; text: string }
export interface AlertInput {
  now: number;
  want: boolean;
  watchdogSeconds: number;
  liveSince: number | null;
  lastChunkAt: number | null;
  kbps: number; targetKbps: number;
  speed: number | null;
  page: null | { connected: boolean; hidden: boolean; silentFor: number; clip: boolean; correlation: number | null; onAir: number; fresh: number; freshMinutes: number; heapUsedMB: number; heapLimitMB: number };
  /** [t, heapMB] over the last hour. */
  heap: readonly (readonly [number, number])[];
  rss: readonly (readonly [number, number])[];
}

/** Growth from the first ten minutes to the last ten, when there is at least 30 minutes of history. */
export function climb(series: readonly (readonly [number, number])[], windowMs = 600_000): { from: number; to: number } | null {
  if (series.length < 4) return null;
  const t0 = series[0][0], t1 = series[series.length - 1][0];
  if (t1 - t0 < 3 * windowMs) return null;
  const avg = (xs: readonly (readonly [number, number])[]) => xs.reduce((a, x) => a + x[1], 0) / Math.max(1, xs.length);
  return { from: avg(series.filter((x) => x[0] <= t0 + windowMs)), to: avg(series.filter((x) => x[0] >= t1 - windowMs)) };
}
const climbing = (c: { from: number; to: number } | null, minMB: number) => Boolean(c && c.to - c.from > minMB && c.to > c.from * 1.3);

export function alerts(a: AlertInput): Alert[] {
  const out: Alert[] = [];
  const p = a.page;
  if (a.want && (!p || !p.connected)) out.push({ id: 'page', level: 'error', text: 'Broadcast page not connected: open #/broadcast (or the station window reloads it).' });
  if (a.want && a.liveSince !== null) {
    const quiet = a.lastChunkAt === null ? (a.now - a.liveSince) / 1000 : (a.now - a.lastChunkAt) / 1000;
    if (quiet > a.watchdogSeconds) out.push({ id: 'chunks', level: 'error', text: `No video chunks for ${Math.round(quiet)} s.` });
    if (a.now - a.liveSince > 30_000 && a.kbps > 0 && a.kbps < a.targetKbps * 0.7) out.push({ id: 'bitrate', level: 'warn', text: `Bitrate low: ${Math.round(a.kbps)} kb/s of ${a.targetKbps}.` });
    if (a.speed !== null && a.speed > 0 && a.speed < 0.95 && a.now - a.liveSince > 30_000) out.push({ id: 'speed', level: 'warn', text: `ffmpeg is behind real time (${a.speed.toFixed(2)}×).` });
  }
  if (p?.connected) {
    if (p.silentFor > 10) out.push({ id: 'silence', level: 'error', text: `Silence for ${Math.round(p.silentFor)} s.` });
    if (p.clip) out.push({ id: 'clip', level: 'warn', text: 'Audio clipping.' });
    if (p.hidden) out.push({ id: 'hidden', level: 'warn', text: 'The broadcast window is hidden: browsers slow hidden tabs. Keep it visible.' });
    if (p.correlation !== null && p.correlation < 0) out.push({ id: 'mono', level: 'warn', text: `Out of phase (correlation ${p.correlation.toFixed(2)}): the mix may thin out on mono speakers.` });
    if (p.onAir < 2) out.push({ id: 'queue', level: 'warn', text: p.onAir ? 'Queue nearly empty: one song on air.' : 'No songs on air: Generate is filling.' });
    else if (p.fresh === 0) out.push({ id: 'fresh', level: 'info', text: 'Every song has played recently: Generate fills until one is fresh again.' });
    else if (p.freshMinutes < 20) out.push({ id: 'fresh', level: 'info', text: `Fresh songs run out in about ${Math.round(p.freshMinutes)} min.` });
    if (p.heapLimitMB > 0 && p.heapUsedMB > p.heapLimitMB * 0.85) out.push({ id: 'heap', level: 'error', text: `Page memory at ${Math.round(p.heapUsedMB)} of ${Math.round(p.heapLimitMB)} MB.` });
  }
  if (climbing(climb(a.heap), 80)) out.push({ id: 'heap-climb', level: 'warn', text: 'Page memory keeps climbing: the next scheduled reload will clear it.' });
  if (climbing(climb(a.rss), 150)) out.push({ id: 'rss-climb', level: 'warn', text: 'Server memory keeps climbing.' });
  return out;
}
