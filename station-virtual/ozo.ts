// ozo's side of the stream manager: its broadcast page, its ffmpeg encode (platform caps), its Keychain keys, its
// picture floor and its stream list (~/.config/ozo/virtual.json). The manager core (core/) knows none of this.
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { readConfig as readStationConfig } from '../modules/broadcast/config';
import { canCopy, flvArgs, hlsArgs, inputOf, redact, teeArgs, teeFailure } from '../modules/broadcast/ffmpeg';
import { readSecret } from '../modules/broadcast/keychain';
import { RadioUploader, uploadPlan } from '../modules/broadcast/radio';
import { startRelay, type Relay } from '../modules/broadcast/relay';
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

/** The keys a stream needs, read (`read`: the Keychain) only for live: its own and every `also` destination's at the
 *  same moment, so target() can refuse the start before anything goes out when one is missing. The bandwidth test
 *  applies to each Twitch destination, the stream's own or an `also` one. */
export function streamKeys(s: VirtualStream, mode: 'test' | 'live', read: (service: string) => string | null, bandwidthTest: boolean): { key: string | null; alsoKeys: (string | null)[] } {
  const key = mode === 'live' && s.key ? withBandwidthTest(read(s.key), s.dest, bandwidthTest) : null;
  const alsoKeys = mode === 'live' && s.dest !== 'file' ? (s.also ?? []).map((a) => withBandwidthTest(read(a.key), a.dest, bandwidthTest)) : [];
  return { key, alsoKeys };
}

/** The encoder's stderr for the stream's log. With several destinations a failed one is dropped and the rest go on
 *  (tee onfail=ignore), so its failure lines are logged, named by destination; each destination at most every 30 s.
 *  Lines arrive already redacted (FfmpegSink) and the stream's log redacts again. */
export function teeWarn(dests: readonly string[], targets: readonly string[], log: (line: string) => void, now = () => Date.now()): (line: string) => void {
  const last = new Map<string, number>();
  return (line) => {
    const f = teeFailure(line, targets); if (!f) return;
    // ffmpeg says one failure twice ("Slave '…': error opening", then "Slave muxer #n failed"): once per destination
    const id = f.index === null ? line : `#${f.index}`, t = now(); if ((last.get(id) ?? -Infinity) > t - 30_000) return; last.set(id, t);
    const who = f.index === null ? (/All tee outputs/i.test(line) ? 'every destination' : 'a destination') : `${dests[f.index] ?? '?'} (destination ${f.index + 1} of ${dests.length})`;
    log(`✗ ${who}: ${line}${f.index === null ? '' : ' (the others keep going; this one is off until the stream restarts)'}`);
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
      // the keys are read from the Keychain only for live, and only the stream holds them; a missing one throws here
      target: (s, mode, stamp) => { const k = streamKeys(s, mode, readSecret, Boolean(o.bandwidthTest)); return target(s, mode, OUT, stamp, k.key, k.alsoKeys); },
      sink(s, mode, mime, t, exit, log) {
        const enc = encoding(s, mode, encode);
        const video = { input: inputOf(mime), ...enc.opts, copyVideo: Boolean(enc.opts.copyVideo) && canCopy(mime) };
        // live: ffmpeg publishes to a loopback relay per destination, each with a stand-in, so no key is ever in an argv
        // (ps shows those); several destinations share one encode through the tee muxer
        const outs = t.secret ? [{ dest: s.dest, url: t.url }, ...(t.more ?? [])] : [];
        const relays: Relay[] = [];
        const closeAll = () => { for (const r of relays) r.close(); };
        try {
          for (const d of outs) relays.push(startRelay(d.url));
          const args = relays.length > 1 ? teeArgs(video, relays.map((r) => r.url), relays.map((r) => r.tcUrl)) : flvArgs(video, relays[0]?.url ?? t.url, relays[0]?.tcUrl);
          const warn = log && relays.length > 1 ? teeWarn(outs.map((d) => d.dest), relays.map((r) => r.url), log) : () => {};
          // either ffmpeg exiting stops the other and reports once, so a restart never leaves one running alone
          let gone = false, all: { stop(): void } | null = null;
          const ex = (why: string) => { if (gone) return; gone = true; all?.stop(); exit(why); };
          const main = new FfmpegSink(s.id, t.shown, ffmpeg, args, () => [t.secret, ...(t.more ?? []).map((m) => m.secret)], { warn, exit: s.radio ? ex : exit, closed: closeAll });
          const sink = withRadio(main, s, mode, mime, ffmpeg, ex, (l) => console.log(`  ${s.id}: ${l}`)); all = sink;
          return { sink, label: enc.label + (relays.length > 1 ? ` · one encode to ${outs.map((d) => d.dest).join(' + ')} (tee)` : '') + (s.radio ? ` + radio ${s.radio} (AAC 128k HLS)` : '') };
        } catch (e) { closeAll(); throw e; }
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
