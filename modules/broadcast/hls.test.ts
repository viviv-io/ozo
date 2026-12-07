// A real ffmpeg run of the radio's HLS writer into a temp folder (skipped where ffmpeg isn't installed): the names fm's
// player reads, fMP4 segments behind an init segment, and the loudness chain's level. Files only; nothing is uploaded.
import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HLS_NAMES, hlsArgs, hlsPcmArgs, LOUDNESS } from './ffmpeg';
import { INIT, kindOf, listed, pending, PLAYLIST, SEGMENT_RX } from './radio';
import { parseMedia } from '../ozo-fm/hlsAudio';
import { readPlaylist } from '../ozo-fm/live';

const ffmpeg = Bun.which('ffmpeg');
const run = (args: string[], stdin?: Uint8Array) => {
  const p = Bun.spawnSync([ffmpeg!, ...args], { stdin: stdin ?? 'ignore', stdout: 'ignore', stderr: 'pipe' });
  if (p.exitCode !== 0) throw new Error(new TextDecoder().decode(p.stderr).slice(-400));
};
/** Pink noise, `secs` long, `db` below full scale, as a WebM (Opus) file: what the page's recorder sends. */
function pageFile(dir: string, secs: number, db: number): string {
  const f = join(dir, 'page.webm');
  run(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `anoisesrc=color=pink:r=48000:d=${secs}:a=1`, '-af', `volume=${db}dB`, '-ac', '2', '-c:a', 'libopus', '-b:a', '160k', '-y', f]);
  return f;
}
/** Integrated loudness and true peak of a playlist's audio, read the way a player would (init + segments). */
function measure(dir: string): { lufs: number; tp: number } {
  const text = readFileSync(join(dir, PLAYLIST), 'utf8');
  const whole = Buffer.concat(listed(text).map((n) => readFileSync(join(dir, n))));
  const f = join(dir, 'whole.mp4'); writeFileSync(f, whole);
  const p = Bun.spawnSync([ffmpeg!, '-hide_banner', '-nostats', '-i', f, '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'], { stderr: 'pipe' });
  const out = new TextDecoder().decode(p.stderr).split('Summary:').pop()!;
  return { lufs: Number(/I:\s+(-?[\d.]+) LUFS/.exec(out)?.[1]), tp: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(out)?.[1]) };
}

test.skipIf(!ffmpeg)('ffmpeg dry run: songs-only writer makes index.m3u8, init.mp4 and .m4s segments fm can read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-hls-'));
  // 20 s of a 440 Hz tone as raw PCM, the way radio.ts feeds its encoder
  const n = 48000 * 20, pcm = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) pcm[2 * i] = pcm[2 * i + 1] = Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / 48000));
  run(hlsPcmArgs({ dir }).filter((a, i, all) => !(a === '-progress' || all[i - 1] === '-progress')), new Uint8Array(pcm.buffer));
  const names = readdirSync(dir);
  expect(names).toContain(PLAYLIST); expect(names).toContain(INIT);
  expect(names.filter((x) => x.endsWith('.ts') || x === 'live.m3u8')).toEqual([]);
  const segs = names.filter((x) => SEGMENT_RX.test(x));
  expect(segs.length).toBeGreaterThanOrEqual(3);
  for (const x of names) expect(kindOf(x)).not.toBeNull();
  const text = readFileSync(join(dir, PLAYLIST), 'utf8');
  expect(text).toContain(`#EXT-X-MAP:URI="${HLS_NAMES.init}"`);
  expect(text).toContain('#EXT-X-TARGETDURATION:6'); expect(text).toContain('#EXT-X-PROGRAM-DATE-TIME:');
  // the input ended, so ffmpeg closed the playlist (fm then says the broadcast has ended); while it runs there is none
  expect(text.trim().endsWith('#EXT-X-ENDLIST')).toBe(true);
  expect(readPlaylist(text, Date.now()).state).toBe('ended');
  const running = text.replace('#EXT-X-ENDLIST\n', '');
  // fm's own readers: the player's parser finds the init and every segment; the on-air check says on air
  const m = parseMedia(running, 'https://fm.test/hls/void-token/index.m3u8');
  expect(m.map).toBe('https://fm.test/hls/void-token/init.mp4');
  expect(m.segs.map((s) => s.uri.split('/').pop())).toEqual(listed(text).filter((x) => x !== INIT));
  expect(m.seq).toBeGreaterThan(1_700_000_000); // numbered from the clock
  expect(readPlaylist(running, Date.now()).state).toBe('on-air');
  // the uploader would send all of it, init first, playlist last
  const order = pending(names.map((name) => ({ name, mtimeMs: 1 })), new Map(), text);
  expect(order[0]).toBe(INIT); expect(order.at(-1)).toBe(PLAYLIST); expect(order.length).toBe(segs.length + 2);
}, 30_000);

test.skipIf(!ffmpeg)('ffmpeg dry run: page audio at -20 and -13 LUFS both come out near -14 LUFS, true peak under -1 dBTP', () => {
  for (const db of [-22, -15]) {
    const dir = mkdtempSync(join(tmpdir(), 'ozo-hls-'));
    const src = pageFile(dir, 40, db);
    run(hlsArgs({ input: 'webm', dir }).map((a) => (a === 'pipe:0' ? src : a)).filter((a, i, all) => !(a === '-progress' || all[i - 1] === '-progress')));
    const { lufs, tp } = measure(dir);
    expect(Math.abs(lufs - LOUDNESS.targetLufs)).toBeLessThanOrEqual(1.5);
    expect(tp).toBeLessThanOrEqual(-1);
  }
}, 60_000);
