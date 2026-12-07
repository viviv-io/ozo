// A small HLS audio player for browsers without native HLS (everything but Safari): Media Source Extensions fed with
// the station's fragmented-MP4 AAC segments (CMAF), no transmuxing. Our own code, so no third-party licence to carry
// (the common HLS players are Apache-2.0; none small and MIT was found, 6 Dec 2026). Lazy-loaded by LivePage.tsx only
// when a broadcast station plays outside Safari. Nova's encoder writes fMP4 segments for it (-hls_segment_type fmp4).
//
// Live edge: it starts three segments from the newest, re-reads the playlist every half target duration, appends each
// new segment once (by media sequence), and drops buffer more than a minute behind. Errors go to onError, once.

export interface MediaSeg { sn: number; uri: string; dur: number }
export interface MediaList { target: number; seq: number; map: string | null; segs: MediaSeg[]; ended: boolean; codecs: string | null }

/** Read a media playlist; URIs resolved against `base`. Throws when it isn't one. */
export function parseMedia(text: string, base: string): MediaList {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines[0] !== '#EXTM3U') throw new Error('not an HLS playlist');
  const abs = (u: string) => new URL(u, base).href;
  let target = 6, seq = 0, map: string | null = null, ended = false, dur = 0;
  const segs: MediaSeg[] = [];
  for (const l of lines) {
    if (l.startsWith('#EXT-X-TARGETDURATION:')) target = Number(l.slice(22)) || 6;
    else if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = Number(l.slice(22)) || 0;
    else if (l.startsWith('#EXT-X-MAP:')) { const m = /URI="([^"]+)"/.exec(l); if (m) map = abs(m[1]!); }
    else if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8)) || 0;
    else if (l === '#EXT-X-ENDLIST') ended = true;
    else if (!l.startsWith('#')) { segs.push({ sn: seq + segs.length, uri: abs(l), dur }); dur = 0; }
  }
  return { target, seq, map, segs, ended, codecs: null };
}

/** Where a listener joins: `back` segments from the newest (all of them when there are fewer). */
export const joinAt = (l: MediaList, back = 3): number => (l.segs.length ? l.segs[Math.max(0, l.segs.length - back)]!.sn : l.seq);

/** The MSE type for the stream (AAC-LC unless the playlist says otherwise). */
export const mimeFor = (codecs: string | null = null): string => `audio/mp4; codecs="${codecs ?? 'mp4a.40.2'}"`;

/** Whether this browser can play the stream through MSE. */
export const canMse = (): boolean => typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported(mimeFor());

export class HlsAudio {
  private ms: MediaSource | null = null;
  private sb: SourceBuffer | null = null;
  private next = -1;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private failed = false;
  private haveMap: string | null = null;
  onError: ((why: string) => void) | null = null;

  private url: string;
  constructor(private audio: HTMLAudioElement, url: string) { this.url = new URL(url, location.href).href; }

  start(): void {
    const ms = (this.ms = new MediaSource());
    this.audio.src = URL.createObjectURL(ms);
    ms.addEventListener('sourceopen', () => void this.loop(), { once: true });
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.audio.pause();
    const src = this.audio.src;
    this.audio.removeAttribute('src');
    this.audio.load();
    if (src.startsWith('blob:')) URL.revokeObjectURL(src);
  }

  private fail(why: string): void {
    if (this.failed || this.stopped) return;
    this.failed = true;
    this.onError?.(why);
  }

  private async get(u: string, as: 'text' | 'bytes'): Promise<string | ArrayBuffer> {
    const r = await fetch(u, { cache: as === 'text' ? 'no-store' : 'default', credentials: 'same-origin' });
    if (!r.ok) throw new Error(`${r.status} for ${new URL(u).pathname}`);
    return as === 'text' ? r.text() : r.arrayBuffer();
  }

  private append(buf: ArrayBuffer): Promise<void> {
    const sb = this.sb!;
    return new Promise((ok, no) => {
      const done = () => { sb.removeEventListener('updateend', done); sb.removeEventListener('error', bad); ok(); };
      const bad = () => { sb.removeEventListener('updateend', done); sb.removeEventListener('error', bad); no(new Error('the browser refused a segment')); };
      sb.addEventListener('updateend', done);
      sb.addEventListener('error', bad);
      sb.appendBuffer(buf);
    });
  }

  private async trim(): Promise<void> {
    const sb = this.sb!, t = this.audio.currentTime;
    if (sb.buffered.length && t - sb.buffered.start(0) > 90) {
      await new Promise<void>((ok) => { sb.addEventListener('updateend', () => ok(), { once: true }); sb.remove(0, t - 60); });
    }
  }

  private async loop(): Promise<void> {
    let wait = 3;
    try {
      const list = parseMedia(await this.get(this.url, 'text') as string, this.url);
      wait = Math.max(1, list.target / 2);
      if (!this.sb) {
        if (!list.map) throw new Error('the stream has no init segment (needs fMP4 segments)');
        this.sb = this.ms!.addSourceBuffer(mimeFor(list.codecs));
        this.next = joinAt(list);
      }
      if (list.map && list.map !== this.haveMap) { await this.append(await this.get(list.map, 'bytes') as ArrayBuffer); this.haveMap = list.map; }
      // Fell off the window (a long stall): rejoin near the live edge.
      if (list.segs.length && this.next < list.segs[0]!.sn) this.next = joinAt(list);
      for (const s of list.segs) {
        if (this.stopped) return;
        if (s.sn < this.next) continue;
        await this.append(await this.get(s.uri, 'bytes') as ArrayBuffer);
        this.next = s.sn + 1;
      }
      await this.trim();
      // Start from the buffered start the first time (the join point), then let it run.
      const b = this.sb.buffered;
      if (b.length && this.audio.currentTime < b.start(0)) this.audio.currentTime = b.start(0);
      if (list.ended) { if (this.ms!.readyState === 'open') this.ms!.endOfStream(); return; }
    } catch (e) {
      this.fail((e as Error).message);
      return;
    }
    if (!this.stopped) this.timer = setTimeout(() => void this.loop(), wait * 1000);
  }
}
