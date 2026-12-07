// ffmpeg for the station: the argument lists (pure, tested), the progress parser and the key redaction.
// The page's MediaRecorder sends WebM (VP8/VP9 + Opus) or fragmented MP4 (H.264 + AAC) on stdin. H.264 in MP4 can pass
// through (-c:v copy); anything else is re-encoded with the Mac's hardware encoder (h264_videotoolbox).
// Nothing here logs. Whatever reaches a log, an event or the page goes through redact() first.

export type InputKind = 'webm' | 'mp4';
export interface VideoOpts {
  input: InputKind;
  /** Copy the H.264 video as it comes (MP4 input only). */
  copyVideo?: boolean;
  width?: number; height?: number; fps?: number;
  videoKbps?: number; audioKbps?: number;
  /** Seconds between keyframes (YouTube asks for 2 to 4). */
  keyframeSeconds?: number;
  encoder?: string;
  /** Constant bitrate (Twitch asks for it; YouTube is happy with it). */
  cbr?: boolean;
}
export const DEFAULTS = { width: 1920, height: 1080, fps: 30, videoKbps: 6000, audioKbps: 160, keyframeSeconds: 2, encoder: 'h264_videotoolbox' } as const;

/** From the recorder's MIME type to the input kind ffmpeg is told about. */
export const inputOf = (mime: string): InputKind => (/mp4/i.test(mime) ? 'mp4' : 'webm');
/** True when the page's video can go out untouched: H.264 in MP4. */
export const canCopy = (mime: string) => /mp4/i.test(mime) && /avc1|h264/i.test(mime);

const head = (input: InputKind) => [
  '-hide_banner', '-loglevel', 'warning', '-nostats', '-progress', 'pipe:1',
  '-fflags', '+genpts',
  '-f', input === 'mp4' ? 'mp4' : 'matroska', '-i', 'pipe:0',
];

function videoCodec(o: VideoOpts): string[] {
  const d = { ...DEFAULTS, ...o };
  if (o.copyVideo && o.input === 'mp4') return ['-c:v', 'copy'];
  const gop = String(Math.round(d.fps * d.keyframeSeconds));
  const enc = d.encoder === 'h264_videotoolbox'
    ? ['-c:v', 'h264_videotoolbox', '-realtime', '1', '-allow_sw', '1', '-profile:v', 'high', ...(o.cbr ? ['-constant_bit_rate', '1'] : [])]
    : ['-c:v', d.encoder, ...(d.encoder === 'libx264' ? ['-preset', 'veryfast', '-tune', 'zerolatency', ...(o.cbr ? ['-x264-params', 'nal-hrd=cbr', '-minrate', `${d.videoKbps}k`] : [])] : [])];
  return [
    ...enc,
    '-vf', `scale=${d.width}:${d.height}:flags=bicubic,fps=${d.fps},format=yuv420p`,
    '-b:v', `${d.videoKbps}k`, '-maxrate', `${d.videoKbps}k`, '-bufsize', `${d.videoKbps * 2}k`,
    '-g', gop, '-keyint_min', gop, '-force_key_frames', `expr:gte(t,n_forced*${d.keyframeSeconds})`,
  ];
}
/** The stream's loudness. The page's audio comes in at different levels (Generate near -20 LUFS, the feed's songs near
 *  -14 at their playback gain), so a fixed gain can't fit both: loudnorm in its live single-pass (dynamic) mode looks
 *  3 s ahead and moves the gain slowly (under 0.25 dB a second on the dry runs, so it doesn't pump), with its
 *  true-peak limiter, then back to 48 kHz. Timestamps are kept, so the video stays in sync (the audio is 3 s later
 *  out of ffmpeg). It aims 1 LU under the target because in this mode it lands about 1 LU above its aim, and its peak
 *  guard sits 2 dB under -1 dBTP to leave room for the AAC encoder's own overshoot. Measured 7 Dec 2026: -13.2 and
 *  -20.2 LUFS in, -14.0 LUFS and -3.1 dBTP out of the AAC encoder. */
export const LOUDNESS = { targetLufs: -14, aimLufs: -15, truePeakDb: -3, lra: 11 } as const;
export const loudnessFilter = () => `loudnorm=I=${LOUDNESS.aimLufs}:TP=${LOUDNESS.truePeakDb}:LRA=${LOUDNESS.lra},aresample=48000`;
/** AAC out. `level`: run the page's audio through the loudness filter (songs-only stations are already at their gain). */
const audioCodec = (kbps: number, level = true) => [...(level ? ['-af', loudnessFilter()] : []), '-c:a', 'aac', '-b:a', `${kbps}k`, '-ar', '48000', '-ac', '2'];

/** Video and audio to FLV: an RTMP address, or a local file for tests. tcUrl: the real ingest address (no key) when
 *  the target is the key relay on loopback (relay.ts), so the RTMP connect names the real server. */
export function flvArgs(o: VideoOpts, target: string, tcUrl?: string): string[] {
  const d = { ...DEFAULTS, ...o };
  return [...head(o.input), '-map', '0:v:0', '-map', '0:a:0', ...videoCodec(o), ...audioCodec(d.audioKbps), '-f', 'flv', ...(target.startsWith('rtmp') ? ['-flvflags', 'no_duration_filesize', ...(tcUrl ? ['-rtmp_tcurl', tcUrl] : [])] : ['-y']), target];
}

/** Several live destinations from one encode (ffmpeg's tee muxer); one failing doesn't stop the others. */
export function teeArgs(o: VideoOpts, targets: string[], tcUrls: (string | undefined)[] = []): string[] {
  const d = { ...DEFAULTS, ...o };
  const esc = (t: string) => t.replace(/([|\[\]\\])/g, '\\$1');
  // the tee unescapes its list once (splitting on |) and each slave's options once more (splitting on :), so a ':' in
  // an option value needs two backslashes; with one, ffmpeg refuses every output ("No option found near //…", seen
  // with ffmpeg 9.1, 7 Dec 2026). Ingest addresses have no backslash, | or brackets.
  const tc = (i: number) => (tcUrls[i] ? `:rtmp_tcurl=${tcUrls[i]!.replace(/:/g, '\\\\:')}` : '');
  return [...head(o.input), '-map', '0:v:0', '-map', '0:a:0', ...videoCodec(o), ...audioCodec(d.audioKbps), '-flags', '+global_header',
    '-f', 'tee', targets.map((t, i) => `[f=flv:onfail=ignore:flvflags=no_duration_filesize${tc(i)}]${esc(t)}`).join('|')];
}

/** A line of ffmpeg's stderr that says one of the tee's outputs failed (onfail=ignore keeps the others going, so this
 *  is the only sign), with the output it names: by its number (#n, from 0) or its address, matched against `targets`
 *  (null: not known, or all of them). null for any other line. */
export function teeFailure(line: string, targets: readonly string[]): { index: number | null } | null {
  if (/All tee outputs failed/i.test(line)) return { index: null };
  const n = line.match(/Slave muxer #(\d+) failed/i);
  if (n) { const i = Number(n[1]); return { index: i < targets.length ? i : null }; }
  const q = line.match(/Slave '([^']*)'/i);
  if (q) { const i = targets.findIndex((t) => q[1].includes(t)); return { index: i >= 0 ? i : null }; }
  return null;
}

export interface HlsOpts { input: InputKind; dir: string; segmentSeconds?: number; listSize?: number; audioKbps?: number }
/** The radio's audio rate (fm's stations: AAC 128 kb/s). */
export const RADIO_KBPS = 128;
/** The radio folder's names, as fm's /live/<station> player reads them (modules/ozo-fm/live.ts playlistUrl):
 *  index.m3u8, an fMP4 init segment (#EXT-X-MAP) and fMP4 media segments, which hlsAudio.ts feeds to Media Source
 *  Extensions outside Safari. Segment numbers are epoch seconds, 10 digits. */
export const HLS_NAMES = { playlist: 'index.m3u8', init: 'init.mp4', segment: 'seg-%06d.m4s' } as const;
/** The HLS muxer's options for a rolling live playlist of fMP4 segments. Numbers start from the clock (epoch seconds),
 *  so a restarted ffmpeg never reuses a segment name or steps the media sequence back; the playlist is written whole
 *  (temp_file). The init segment keeps its name across restarts (same codec settings), so it is uploaded with a short
 *  cache, like the playlist. */
const hlsOut = (dir: string, seg: number, listSize: number) => ['-f', 'hls', '-hls_time', String(seg), '-hls_list_size', String(listSize),
  '-hls_flags', 'delete_segments+independent_segments+program_date_time+temp_file', '-hls_start_number_source', 'epoch',
  '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', HLS_NAMES.init,
  '-hls_segment_filename', `${dir}/${HLS_NAMES.segment}`, '-y', `${dir}/${HLS_NAMES.playlist}`];
/** The radio: audio only, AAC (at the stream's loudness) in 6 s fMP4 HLS segments, written to a local folder (an
 *  uploader may copy them on). */
export function hlsArgs(o: HlsOpts): string[] {
  return [...head(o.input), '-map', '0:a:0', '-vn', ...audioCodec(o.audioKbps ?? RADIO_KBPS), ...hlsOut(o.dir, o.segmentSeconds ?? 6, o.listSize ?? 10)];
}
/** A songs-only station (no page): one long-running encoder takes raw PCM (48 kHz stereo s16le) on stdin and writes the
 *  same HLS, so song changes leave no gap or discontinuity in the stream. */
export function hlsPcmArgs(o: { dir: string; segmentSeconds?: number; listSize?: number; audioKbps?: number }): string[] {
  return ['-hide_banner', '-loglevel', 'warning', '-nostats', '-progress', 'pipe:1', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0',
    ...audioCodec(o.audioKbps ?? RADIO_KBPS, false), ...hlsOut(o.dir, o.segmentSeconds ?? 6, o.listSize ?? 10)];
}
/** One song for that encoder: decoded in real time (-re), at its playback gain (to about -14 LUFS), a limiter at
 *  -1 dBFS as a guard, out as raw PCM on stdout. */
export function pcmDecodeArgs(file: string, gainDb: number): string[] {
  return ['-hide_banner', '-loglevel', 'error', '-nostdin', '-re', '-i', file, '-map', '0:a:0', '-vn',
    '-af', `volume=${gainDb.toFixed(1)}dB,alimiter=limit=0.891:level=false`, '-ar', '48000', '-ac', '2', '-f', 's16le', 'pipe:1'];
}

/** YouTube's primary ingest over RTMPS (TLS on 443): the key never crosses the network in the clear. */
export const YOUTUBE_RTMPS = 'rtmps://a.rtmps.youtube.com:443/live2';
/** YouTube's old plain-RTMP primary ingest (port 1935, no TLS: the key travels in the clear). Kept only to recognise it. */
export const YOUTUBE_PLAIN_RTMP = 'rtmp://a.rtmp.youtube.com/live2';
/** A config that still names YouTube's plain primary ingest gets the RTMPS one: same server, same key, over TLS.
 *  Every other address comes back as it was (check it with plainRtmp). */
export const secureIngest = (url: string): string => (/^rtmp:\/\/a\.rtmp\.youtube\.com(:1935)?\/live2\/*$/i.test(url) ? YOUTUBE_RTMPS : url);
/** A warning for a live address without TLS (rtmp://, not loopback): the key would cross the network in the clear.
 *  null for rtmps and for this Mac. */
export function plainRtmp(url: string): string | null {
  const m = url.match(/^rtmp:\/\/([^/:\s]+)/i);
  if (!m || /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(m[1])) return null;
  return `${shownUrl(url)} is plain rtmp: the stream key crosses the network unencrypted. Use the platform's rtmps:// address.`;
}
/** Twitch picks the nearest ingest itself at this address; station.json can name a specific one. */
export const TWITCH_RTMPS = 'rtmps://ingest.global-contribute.live-video.net/app';
/** The ingest address with the key; only ever handed to spawn(), never shown. */
export const rtmpUrl = (base: string, key: string) => `${base.replace(/\/+$/, '')}/${key}`;
/** What the page and logs show instead: live2/**** */
export const shownUrl = (base: string) => `${base.replace(/\/+$/, '')}/****`;

/** Every secret in the text cut to ****, plus anything that looks like a YouTube key after live2/. */
export function redact(text: string, secrets: readonly (string | null | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('****');
  return out.replace(/(live2?\/|\/app\/)[^\s/'"|\]]+/gi, '$1****').replace(/(rtmps?:\/\/[^\s'"]*?\/)([A-Za-z0-9]{4}-[A-Za-z0-9-]{8,})/g, '$1****');
}

export interface Progress { frame: number; fps: number; kbps: number; speed: number; drop: number; dup: number; outSeconds: number; sizeBytes: number; state: string }
export const emptyProgress = (): Progress => ({ frame: 0, fps: 0, kbps: 0, speed: 0, drop: 0, dup: 0, outSeconds: 0, sizeBytes: 0, state: '' });
/** One `-progress` block (key=value lines). Returns the updated progress; `progress=` ends a block. */
export function parseProgress(lines: string, into: Progress = emptyProgress()): Progress {
  for (const raw of lines.split('\n')) {
    const i = raw.indexOf('='); if (i < 0) continue;
    const k = raw.slice(0, i).trim(), v = raw.slice(i + 1).trim();
    const n = parseFloat(v);
    switch (k) {
      case 'frame': into.frame = n || 0; break;
      case 'fps': into.fps = n || 0; break;
      case 'bitrate': into.kbps = v.endsWith('kbits/s') ? n : 0; break;
      case 'speed': into.speed = n || 0; break;
      case 'drop_frames': into.drop = n || 0; break;
      case 'dup_frames': into.dup = n || 0; break;
      case 'out_time_us': case 'out_time_ms': into.outSeconds = (n || 0) / 1e6; break;
      case 'total_size': into.sizeBytes = n || 0; break;
      case 'progress': into.state = v; break;
    }
  }
  return into;
}

/** Reconnect delay: 1, 2, 4 … 60 s, with a little jitter so two stations don't retry in step. */
export const backoff = (attempt: number, rand = Math.random) => Math.min(60_000, 1000 * 2 ** Math.max(0, attempt)) * (0.9 + 0.2 * rand());
