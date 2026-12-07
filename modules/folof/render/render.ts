#!/usr/bin/env bun
// folof offline renders: a song in, a frame-exact video out, drawn by one headless Brave and encoded by ffmpeg.
//
//   bun render.ts <song> --format canvas|video|square|vertical|portrait|story [--preset sacred-flower-bloom] [--midi song.mid]
//                 [--als song.als] [--start 0] [--seconds N] [--bars N] [--fps 30] [--4k] [--strength 1] [--out dir]
//
// canvas   Spotify Canvas: 608x1080 (9:16), a whole number of bars between 3 and 8 s, no audio, a seamless loop
//          (an extra half second is drawn and crossfaded into the start), with a loop check printed at the end.
// video    music video: 1920x1080 (3840x2160 with --4k), the whole song (or --seconds), audio muxed; sections morph the form.
// square   social cut 1080x1080, audio muxed.   vertical  social cut 1080x1350 (4:5), audio muxed.
// portrait 1080x1440 (3:4), audio muxed.        story     1080x1920 (9:16, a story or a short), audio muxed.
//
// Writes to <project>/Staging/Visuals/<date>/<song - format - preset>/ with a PROVENANCE.md beside it. Prints each step.
import { spawn, spawnSync } from 'bun';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { startServer } from './server';

const SANDBOX = process.env.OZO_MUSIC_ROOT ?? (() => { throw new Error('set OZO_MUSIC_ROOT to the project folder'); })();
const BRAVE = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
const PY = '/opt/homebrew/bin/python3.11';
const SCRATCH = process.env.FOLOF_SCRATCH ?? '/private/tmp/folof-render';
const step = (m: string) => console.log(`▸ ${m}`);

type Format = 'canvas' | 'video' | 'square' | 'vertical' | 'portrait' | 'story';
const SIZES: Record<Format, [number, number]> = { canvas: [608, 1080], video: [1920, 1080], square: [1080, 1080], vertical: [1080, 1350], portrait: [1080, 1440], story: [1080, 1920] };

function args() {
  const a = process.argv.slice(2);
  const o: Record<string, string | boolean> = {};
  const pos: string[] = [];
  for (let i = 0; i < a.length; i++) {
    const k = a[i]!;
    if (k === '--4k') o['4k'] = true;
    else if (k.startsWith('--')) o[k.slice(2)] = a[++i]!;
    else pos.push(k);
  }
  if (!pos[0] || !o.format) { console.log(readFileSync(import.meta.path, 'utf8').split('\n').slice(1, 14).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(1); }
  return { song: resolve(pos[0]), ...o } as { song: string; format: Format; preset?: string; midi?: string; als?: string; start?: string; seconds?: string; bars?: string; fps?: string; '4k'?: boolean; strength?: string; out?: string };
}

function run(cmd: string[], what: string) {
  const r = spawnSync(cmd, { stdout: 'inherit', stderr: 'inherit' });
  if (r.exitCode !== 0) throw new Error(`${what} failed (${r.exitCode})`);
}

/** Mean absolute difference of the last frame to the first, against the median frame-to-frame difference. */
function loopCheck(file: string) {
  const w = 152, h = 270;
  const raw = spawnSync(['ffmpeg', '-v', 'error', '-i', file, '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { stdout: 'pipe' }).stdout;
  const size = w * h * 3, n = Math.floor(raw.length / size);
  const diff = (a: number, b: number) => { let s = 0; for (let i = 0; i < size; i++) s += Math.abs(raw[a * size + i]! - raw[b * size + i]!); return s / size; };
  const steps: number[] = [];
  for (let i = 1; i < n; i++) steps.push(diff(i - 1, i));
  steps.sort((x, y) => x - y);
  const median = steps[Math.floor(steps.length / 2)] ?? 0, max = steps.at(-1) ?? 0;
  const seam = diff(n - 1, 0);
  return { frames: n, seam, median, max, ok: seam <= Math.max(max, median * 2) };
}

async function main() {
  const o = args();
  const fmt = o.format;
  if (!(fmt in SIZES)) throw new Error(`unknown format ${fmt}`);
  const fps = Number(o.fps ?? 30);
  const [w, h] = fmt === 'video' && o['4k'] ? [3840, 2160] : SIZES[fmt];
  const preset = o.preset || (fmt === 'canvas' ? 'sacred-flower-bloom' : 'sacred-metatron-kicks');
  const start = Number(o.start ?? 0);
  const date = new Date().toISOString().slice(0, 10);
  mkdirSync(SCRATCH, { recursive: true });
  const work = mkdtempSync(join(SCRATCH, `${fmt}-`));
  const name = basename(o.song, extname(o.song));
  const t0 = performance.now();

  // 1. how long, and the analysis
  let seconds = o.seconds ? Number(o.seconds) : 0;
  let loopFrames = 0, tail = 0, bars = 0;
  const pre = join(work, 'analysis.json');
  const analyse = (secs?: number) => run([PY, join(import.meta.dir, 'analyse.py'), o.song, pre, '--fps', String(fps), '--start', String(start),
    ...(secs ? ['--seconds', String(secs)] : []), ...(o.midi ? ['--midi', resolve(o.midi)] : []), ...(o.als ? ['--als', resolve(o.als)] : [])], 'analysis');
  if (fmt === 'canvas') {
    analyse(12);
    const bpm = JSON.parse(readFileSync(pre, 'utf8')).bpm as number;
    const bar = 240 / bpm;
    bars = o.bars ? Number(o.bars) : Math.max(1, Math.floor(8 / bar));
    while (bars * bar > 8) bars--;
    if (bars * bar < 3) bars = Math.ceil(3 / bar);
    loopFrames = Math.round(bars * bar * fps);
    tail = Math.round(fps / 2);
    seconds = (loopFrames + tail) / fps;
    step(`Canvas loop: ${bars} bars at ${bpm} BPM = ${(loopFrames / fps).toFixed(3)} s (${loopFrames} frames) plus a ${tail}-frame crossfade tail`);
  } else analyse(seconds || undefined);
  const analysis = JSON.parse(readFileSync(pre, 'utf8'));
  if (!seconds) seconds = analysis.seconds;
  const frames = fmt === 'canvas' ? loopFrames + tail : Math.floor(seconds * fps);
  if (analysis.frames.length < frames) step(`note: the audio covers ${analysis.frames.length} frames; the rest run on silence`);

  // 2. server + ffmpeg, then one headless Brave
  const silent = join(work, 'frames.mp4');
  const job = { preset, width: w, height: h, fps, frames, loopFrames, strength: Number(o.strength ?? 1), analysis };
  const srv = await startServer({ job, fps, out: silent });
  const url = `http://127.0.0.1:${srv.port}/render.html`;
  step(`rendering ${frames} frames at ${w}x${h}, ${fps} fps, preset ${preset}, in one headless Brave (nice 15)`);
  const profile = mkdtempSync(join(SCRATCH, 'brave-'));
  const brave = spawn(['nice', '-n', '15', BRAVE, '--headless=new', '--use-angle=metal', '--disable-gpu-sandbox', '--enable-gpu', '--ignore-gpu-blocklist',
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', `--window-size=${Math.min(w, 1920)},${Math.min(h, 1920)}`, url], { stdout: 'ignore', stderr: 'ignore' });
  const r0 = performance.now();
  let result: { frames: number; error?: string };
  try { result = await srv.done; } finally { brave.kill(); await brave.exited; await srv.stop(); rmSync(profile, { recursive: true, force: true }); }
  const renderSecs = (performance.now() - r0) / 1000;
  if (result.error) throw new Error(`render page: ${result.error}`);
  step(`${result.frames} frames drawn in ${renderSecs.toFixed(1)} s (${(renderSecs * 1000 / result.frames).toFixed(0)} ms a frame)`);

  // 3. finish: crossfade loop for Canvas, audio for the rest
  const tag = fmt === 'video' && o['4k'] ? 'video-4k' : fmt;
  // one folder per render, so each keeps its own PROVENANCE.md
  const outDir = join(resolve(o.out ?? join(SANDBOX, 'Staging/Visuals', date)), `${name} - ${tag} - ${preset}`);
  mkdirSync(outDir, { recursive: true });
  const final = join(outDir, `${name} - ${tag} - ${preset}.mp4`);
  if (fmt === 'canvas') {
    step(`crossfading the last ${tail} frames into the first, so the loop has no seam`);
    run(['nice', '-n', '15', 'ffmpeg', '-v', 'error', '-y', '-i', silent, '-filter_complex',
      `[0:v]split[a][b];[a]trim=start_frame=0:end_frame=${loopFrames},setpts=PTS-STARTPTS[main];` +
      // the tail (frames N..N+F) laid over the start, its alpha fading 1 -> 0, so frame 0 is frame N and frame F is itself
      `[b]trim=start_frame=${loopFrames}:end_frame=${loopFrames + tail},setpts=PTS-STARTPTS,format=yuva420p,fade=t=out:s=0:n=${tail}:alpha=1[tail];` +
      `[main][tail]overlay=eof_action=pass,format=yuv420p[v]`,
      '-map', '[v]', '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', final], 'loop crossfade');
  } else {
    step('muxing the song audio');
    run(['nice', '-n', '15', 'ffmpeg', '-v', 'error', '-y', '-i', silent, '-ss', String(start), '-t', (frames / fps).toFixed(4), '-i', o.song,
      '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k', '-shortest', '-movflags', '+faststart', final], 'audio mux');
  }
  const mb = statSync(final).size / 1e6;
  step(`wrote ${final} (${mb.toFixed(2)} MB)`);
  if (fmt === 'canvas') {
    const lc = loopCheck(final);
    step(`loop check: seam ${lc.seam.toFixed(2)} vs median step ${lc.median.toFixed(2)} (largest ${lc.max.toFixed(2)}) over ${lc.frames} frames: ${lc.ok ? 'seamless' : 'SEAM VISIBLE'}`);
    if (mb > 8) step('note: over 8 MB; Spotify may refuse it, render with --bars fewer');
  }
  if (!process.env.FOLOF_KEEP) rmSync(work, { recursive: true, force: true }); else step(`kept the working files in ${work}`);

  // 4. provenance
  run([PY, join(SANDBOX, 'Tools/provenance.py'), 'song', outDir, '--script', 'Tools/ozo/modules/folof/render/render.ts',
    '--script', 'Tools/ozo/modules/folof/render/analyse.py', '--model', 'none: plain shader maths',
    '--note', `${basename(final)}: folof preset ${preset}, ${w}x${h} ${fps} fps, from ${o.song.replace(SANDBOX + '/', '')}${o.midi ? ' with MIDI' : ''}${bars ? `, ${bars}-bar loop` : ''}`], 'provenance');
  step(`done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((e: Error) => { console.error(`✗ ${e.message}`); process.exit(1); });
