// ozo's side of the stream manager: its broadcast page, its ffmpeg encode (platform caps), its Keychain keys, its
// picture floor and its stream list (~/.config/ozo/virtual.json). The manager core (core/) knows none of this.
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { readConfig as readStationConfig } from '../modules/broadcast/config';
import { canCopy, flvArgs, hlsArgs, inputOf, redact } from '../modules/broadcast/ffmpeg';
import { readSecret } from '../modules/broadcast/keychain';
import { RadioUploader, uploadPlan } from '../modules/broadcast/radio';
import { startRelay } from '../modules/broadcast/relay';
import { FfmpegSink } from '../modules/broadcast/sinks';
import { browserArgs, configFile, dark, encoding, findBrowser, pageUrl, readConfig, readRaw, savedStream, target, validateStream, type VirtualConfig, type VirtualStream } from './config';
import type { Store } from './core/manager';
import { writeJson } from './core/store';
import type { Adapter } from './core/stream';
import { sh } from './core/types';

export const APP = join(import.meta.dir, '..');
export const DATA = join(APP, 'data', 'broadcast'), OUT = join(DATA, 'virtual'), STATUS = join(DATA, 'virtual.json');
/** A radio station's local HLS folder. */
export const radioDir = (station: string) => join(DATA, 'radio', station);

/** The stream's encoder plus, when it carries a radio station, a second ffmpeg for the HLS audio; in live mode only,
 *  an uploader copies that folder to R2 (if station.json turns it on and the key is there). One stop ends all three. */
function withRadio(main: FfmpegSink, s: VirtualStream, mode: 'test' | 'live', mime: string, ffmpeg: string, exit: (why: string) => void, log: (l: string) => void) {
  if (!s.radio) return main;
  const dir = radioDir(s.radio); mkdirSync(dir, { recursive: true });
  const hls = new FfmpegSink(`${s.id}-radio`, `radio ${s.radio}: local HLS`, ffmpeg, hlsArgs({ input: inputOf(mime), dir }), () => [], { warn: () => {}, exit });
  const cfg = readStationConfig(), plan = uploadPlan(cfg);
  const up = mode === 'live' && plan.enabled ? new RadioUploader(cfg, dir, s.radio, { log }).start() : null;
  log(`radio ${s.radio}: HLS in data/broadcast/radio/${s.radio}/${mode === 'live' ? ` · R2: ${plan.why}` : ' · test: no upload'}`);
  return {
    name: main.name, label: main.label, get progress() { return main.progress; }, get pid() { return main.pid; },
    write(b: Uint8Array) { main.write(b); hls.write(b); },
    stop() { up?.stop(); hls.stop(); main.stop(); },
  };
}

/** The adapter, or why this machine can't run streams. encode: test files encoded as live would be. */
/** bandwidthTest: Twitch's test mode (the key with ?bandwidthtest=true): the ingest takes the stream, the channel never
 *  goes live. The first real test of a new build or key uses it (run.ts live --bandwidth-test). */
export const withBandwidthTest = (key: string | null, dest: string, on: boolean) => (key && on && dest === 'twitch' ? `${key}?bandwidthtest=true` : key);
export function ozoAdapter(config: VirtualConfig, encode = false, o: { bandwidthTest?: boolean } = {}): { adapter: Adapter<VirtualStream> | null; why: string | null } {
  const browser = findBrowser(config), ffmpeg = Bun.which('ffmpeg');
  if (!browser) return { adapter: null, why: 'No Chromium-family browser found (Chrome, Chromium, Brave or Edge). Set "browser" in the config.' };
  if (!ffmpeg) return { adapter: null, why: 'ffmpeg is not installed.' };
  return {
    why: null,
    adapter: {
      browser,
      pageUrl: (s, port, extra) => pageUrl(config, s, port, extra),
      // muted on this Mac unless station.json says localAudio "on" (read at each launch)
      browserArgs: (url, profile, headful) => browserArgs(url, profile, headful, readStationConfig().localAudio),
      // the key is read from the Keychain only for live, and only the stream holds it
      target: (s, mode, stamp) => target(s, mode, OUT, stamp, mode === 'live' && s.key ? withBandwidthTest(readSecret(s.key), s.dest, Boolean(o.bandwidthTest)) : null),
      sink(s, mode, mime, t, exit) {
        const enc = encoding(s, mode, encode);
        // live: ffmpeg publishes to a loopback relay with a stand-in, so the key is never in an argv (ps shows those)
        const relay = t.secret ? startRelay(t.url) : null;
        const args = flvArgs({ input: inputOf(mime), ...enc.opts, copyVideo: Boolean(enc.opts.copyVideo) && canCopy(mime) }, relay?.url ?? t.url, relay?.tcUrl);
        try {
          // either ffmpeg exiting stops the other and reports once, so a restart never leaves one running alone
          let gone = false, all: { stop(): void } | null = null;
          const ex = (why: string) => { if (gone) return; gone = true; all?.stop(); exit(why); };
          const main = new FfmpegSink(s.id, t.shown, ffmpeg, args, () => [t.secret], { warn: () => {}, exit: s.radio ? ex : exit, closed: () => relay?.close() });
          const sink = withRadio(main, s, mode, mime, ffmpeg, ex, (l) => console.log(`  ${s.id}: ${l}`)); all = sink;
          return { sink, label: enc.label + (s.radio ? ` + radio ${s.radio} (AAC 128k HLS)` : '') };
        } catch (e) { relay?.close(); throw e; }
      },
      redact: (text, secrets) => redact(text, secrets),
      dark: (l, sp) => dark(l, sp),
    },
  };
}

/** The stream list in ~/.config/ozo/virtual.json (its other fields kept as they are). */
export const ozoStore = (file = configFile()): Store<VirtualStream> => ({
  read: () => { const { config, problems } = readConfig(file); return { streams: config.streams, problems }; },
  write: (streams) => writeJson(file, { ...readRaw(file), streams: streams.map(savedStream) }),
  validate: validateStream,
});

/** The build that would go out: the short commit hash of this checkout. */
export function buildHash(): string { return sh(['git', '-C', APP, 'rev-parse', '--short=10', 'HEAD']).trim(); }
