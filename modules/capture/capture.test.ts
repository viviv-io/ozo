// Capture tests: the look-back ring (wrap, order, alignment), trim and normalise, the WAV header, MIDI timing
// against the audio, the WebM scanner a video capture is cut with, the prefs (capture and the MIDI input choice),
// the staging route (loopback only, stg id and catalog row, never overwrites, dev only), and the tap's CPU cost.
import { describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { StereoRing } from './core/tap-processor.js';
import { encodeWav, normalise, peakOf, trimSilence, gainToDb } from './core/audio';
import { MidiLog, encodeMidi, lastTake, readMidi, sliceMidi } from './core/midi';
import { CaptureSession } from './core/session';
import { WebmScanner } from './core/webm';
import { VideoRing } from './core/video';
import { CAPTURE_PREFS_KEY, defaultCapturePrefs, listening, loadCapturePrefs, midiOn, reportListening, saveCapturePrefs, subscribeCapturePrefs, toolOn } from './prefs';
import { keepCapture, keepStem } from './keep';
import { MIDI_CHOICE_KEY, loadMidiChoice, resolveMidiChoice, saveMidiChoice } from '../instruments/midiChoice';
import { fromThisMachine, makeRoutes, stageCapture } from './routes';

const ramp = (from: number, n: number) => Float32Array.from({ length: n }, (_, i) => from + i);
const memStore = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };

describe('StereoRing', () => {
  test('keeps the newest frames in order across the wrap, with the end frame', () => {
    const r = new StereoRing(1000);
    let frame = 0;
    for (let b = 0; b < 20; b++) { const l = ramp(frame, 128); r.write(l, ramp(-frame, 128), 128, frame + 128); frame += 128; }
    const s = r.snapshot();
    expect(s.left.length).toBe(1000);
    expect(s.endFrame).toBe(frame);
    // oldest held is frame - 1000, newest frame - 1
    expect(s.left[0]).toBe(frame - 1000);
    expect(s.left[999]).toBe(frame - 1);
    for (let i = 1; i < 1000; i++) expect(s.left[i]! - s.left[i - 1]!).toBe(1);
    expect(s.right[999]).toBe(-(frame - 128) + 127);
  });

  test('before it fills it returns only what was written; a write larger than the ring keeps the tail; mono copies', () => {
    const r = new StereoRing(300);
    r.write(ramp(0, 128), null, 128, 128);
    let s = r.snapshot();
    expect(s.left.length).toBe(128);
    expect([...s.right]).toEqual([...s.left]);
    r.write(ramp(1000, 500), ramp(1000, 500), 500, 628);
    s = r.snapshot();
    expect(s.left.length).toBe(300);
    expect(s.left[0]).toBe(1200);
    expect(s.left[299]).toBe(1499);
    r.clear();
    expect(r.snapshot().left.length).toBe(0);
  });

  test('CPU: a 120 s ring takes a 48 kHz stream at well under 1% of real time', () => {
    const r = new StereoRing(120 * 48000);
    const l = new Float32Array(128).fill(0.1), rr = new Float32Array(128).fill(-0.1);
    const blocks = Math.round((60 * 48000) / 128); // one minute of audio
    const t0 = performance.now();
    for (let i = 0; i < blocks; i++) r.write(l, rr, 128, (i + 1) * 128);
    const ms = performance.now() - t0;
    const share = ms / 60_000;
    console.log(`capture tap: 60 s of stereo audio written in ${ms.toFixed(1)} ms (${(share * 100).toFixed(3)}% of real time)`);
    expect(share).toBeLessThan(0.01);
  });
});

describe('trim, normalise, WAV', () => {
  const sr = 48000;
  const take = () => {
    const n = sr * 2, left = new Float32Array(n), right = new Float32Array(n);
    for (let i = sr / 2; i < sr; i++) { left[i] = 0.25 * Math.sin(i / 10); right[i] = 0.2 * Math.sin(i / 11); }
    return { left, right, sampleRate: sr };
  };

  test('trims to the sound plus a 50 ms pre-roll and 150 ms tail', () => {
    const t = trimSilence(take())!;
    const firstLoud = sr / 2;
    expect(t.start).toBe(firstLoud - 0.05 * sr);
    expect(Math.abs(t.end - (sr + 0.15 * sr))).toBeLessThanOrEqual(2);
    expect(trimSilence({ left: new Float32Array(100), right: new Float32Array(100), sampleRate: sr })).toBeNull();
  });

  test('normalises the peak to -1 dBFS, up or down, and caps the gain', () => {
    const t = trimSilence(take())!;
    const g = normalise(t);
    expect(gainToDb(peakOf(t))).toBeCloseTo(-1, 3);
    expect(g).toBeGreaterThan(0);
    const hot = { left: Float32Array.of(0, 1.5, -0.5), right: Float32Array.of(0, 0.1, 0), sampleRate: sr };
    normalise(hot);
    expect(peakOf(hot)).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6);
    const faint = { left: Float32Array.of(0.0001), right: Float32Array.of(0), sampleRate: sr };
    expect(normalise(faint)).toBeCloseTo(30, 3);
  });

  test('the WAV header says stereo 24-bit at the rate, and the sizes add up', () => {
    const a = { left: Float32Array.of(0, 0.5, -1), right: Float32Array.of(1, -0.5, 0), sampleRate: 44100 };
    const w = encodeWav(a);
    const v = new DataView(w.buffer);
    const s = (o: number, n: number) => String.fromCharCode(...w.subarray(o, o + n));
    expect(s(0, 4)).toBe('RIFF'); expect(s(8, 4)).toBe('WAVE'); expect(s(12, 4)).toBe('fmt '); expect(s(36, 4)).toBe('data');
    expect(v.getUint32(4, true)).toBe(w.length - 8);
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(44100);
    expect(v.getUint32(28, true)).toBe(44100 * 6);
    expect(v.getUint16(32, true)).toBe(6);
    expect(v.getUint16(34, true)).toBe(24);
    expect(v.getUint32(40, true)).toBe(3 * 6);
    const s24 = (o: number) => ((w[o]! | (w[o + 1]! << 8) | (w[o + 2]! << 16)) << 8) >> 8;
    expect(s24(44 + 3)).toBe(8388607); // frame 0 right = 1.0
    expect(s24(44 + 12)).toBe(-8388607); // frame 2 left = -1.0
  });
});

describe('MIDI', () => {
  test('the log keeps the last few minutes, channel messages only', () => {
    const log = new MidiLog(60);
    log.push([0xf8], 0, 0); // clock: dropped
    log.push([0x90, 60, 100], 0, 0);
    log.push([0x80, 60, 0], 1, 1000);
    log.push([0x90, 62, 100], 100, 100_000); // 100 s later: the first two fall out
    expect(log.size).toBe(1);
    log.enabled = false;
    log.push([0x90, 64, 1], 0, 100_001);
    expect(log.size).toBe(1);
  });

  test('a slice carries held notes and the pedal in at 0 and lets them go at the end', () => {
    const log = new MidiLog();
    log.push([0xb0, 64, 127], 0.5, 500);
    log.push([0x90, 60, 90], 1, 1000);
    log.push([0x90, 64, 80], 3, 3000);
    log.push([0xe0, 0, 0x60], 3.5, 3500);
    log.push([0x80, 60, 0], 4, 4000);
    const ev = sliceMidi(log.all(), 2, 5);
    expect(ev.map((e) => [e.t, ...e.data])).toEqual([
      [0, 0xb0, 64, 127], [0, 0x90, 60, 90], [1, 0x90, 64, 80], [1.5, 0xe0, 0, 0x60], [2, 0x80, 60, 0], [3, 0x80, 64, 0x40], [3, 0xb0, 64, 0],
    ]);
  });

  test('the last take ends at a 10 s gap with nothing held', () => {
    const log = new MidiLog();
    log.push([0x90, 60, 90], null, 0); log.push([0x80, 60, 0], null, 500);
    log.push([0x90, 62, 90], null, 20_000); log.push([0x80, 62, 0], null, 21_000);
    log.push([0x90, 64, 90], null, 23_000); log.push([0x80, 64, 0], null, 24_000);
    const [from, to] = lastTake(log.all())!;
    expect(from).toBeCloseTo(19.95, 5);
    expect(to).toBeCloseTo(24.05, 5);
  });

  test('a .mid round-trips at under a tick, at the tempo given', () => {
    const ev = [{ t: 0, data: Uint8Array.of(0x90, 60, 100) }, { t: 0.123456, data: Uint8Array.of(0xb0, 1, 64) }, { t: 1.5, data: Uint8Array.of(0x80, 60, 64) }];
    for (const bpm of [120, 87.5]) {
      const back = readMidi(encodeMidi(ev, { bpm, name: 'test' }));
      expect(back.bpm).toBeCloseTo(bpm, 3);
      const tick = 60 / (bpm * back.ppq);
      back.events.forEach((e, i) => { expect(Math.abs(e.t - ev[i]!.t)).toBeLessThanOrEqual(tick / 2 + 1e-9); expect([...e.data]).toEqual([...ev[i]!.data]); });
    }
  });

  test('MIDI lines up with the audio: a note sent at an impulse lands on it in the files', () => {
    const sr = 48000;
    const s = new CaptureSession();
    const n = sr * 4, left = new Float32Array(n), right = new Float32Array(n);
    const endFrame = 10 * sr; // the ring ends 10 s into the context
    const hitIndex = sr * 2 + 123; // an impulse 2 s (and 123 frames) into the ring
    left[hitIndex] = 0.5; right[hitIndex] = 0.5;
    const hitCtx = (endFrame - n + hitIndex) / sr;
    s.midi.push([0x90, 60, 100], hitCtx, 0);
    s.midi.push([0x80, 60, 0], hitCtx + 0.001, 1);
    const r = s.assemble([{ left, right, sampleRate: sr, endFrame }], { source: { id: 'x', name: 'Test' } })!;
    const wav = r.files.find((f) => f.name.endsWith('.wav'))!.data as Uint8Array;
    const mid = readMidi(r.files.find((f) => f.name.endsWith('.mid'))!.data as Uint8Array);
    // find the impulse in the WAV (24-bit stereo, left channel)
    let at = -1;
    for (let i = 0; i < (wav.length - 44) / 6; i++) { const o = 44 + i * 6; const v = ((wav[o]! | (wav[o + 1]! << 8) | (wav[o + 2]! << 16)) << 8) >> 8; if (v > 1000) { at = i; break; } }
    expect(at).toBe(Math.round(0.05 * sr)); // the pre-roll
    const noteAt = mid.events.find((e) => e.data[0] === 0x90)!.t;
    expect(Math.abs(noteAt - at / sr)).toBeLessThanOrEqual(60 / (120 * 960) / 2 + 1e-9);
    expect(r.info.gainDb).toBeCloseTo(gainToDb(10 ** (-1 / 20) / 0.5), 2);
    const info = JSON.parse(new TextDecoder().decode(r.files.find((f) => f.name.endsWith('.json'))!.data as Uint8Array));
    expect(info.source).toEqual({ id: 'x', name: 'Test' });
    expect(info.midiEvents).toBe(2);
  });

  test('with no audio, Capture keeps the last MIDI take alone; with nothing played, nothing', () => {
    const s = new CaptureSession();
    expect(s.assemble([], { source: { id: 'x', name: 'X' } })).toBeNull();
    s.midi.push([0x90, 60, 100], null, 1000); s.midi.push([0x80, 60, 0], null, 1500);
    const r = s.assemble([], { source: { id: 'x', name: 'X' } })!;
    expect(r.files.map((f) => f.name.split('.').pop())).toEqual(['mid', 'json']);
    expect(r.info.audio).toBe(false);
  });
});

// A tiny WebM like MediaRecorder writes: header, Segment and Clusters of unknown size, video track 1, audio 2.
function vint(n: number, len = 0): number[] {
  if (!len) len = n < 127 ? 1 : n < 16383 ? 2 : n < 2097151 ? 3 : 4;
  const out: number[] = [];
  for (let i = len - 1; i >= 0; i--) out.push(Math.floor(n / 256 ** i) & 0xff);
  out[0]! |= 1 << (8 - len);
  return out;
}
const idb = (id: number) => { const b: number[] = []; while (id) { b.unshift(id & 0xff); id = Math.floor(id / 256); } return b; };
const el = (id: number, body: number[]) => [...idb(id), ...vint(body.length), ...body];
const UNKNOWN = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
function fakeWebm(clusters: { ms: number; key: boolean }[]): { bytes: Uint8Array; offsets: number[]; head: number } {
  const head = [
    ...el(0x1a45dfa3, el(0x4282, [0x77, 0x65, 0x62, 0x6d])),
    ...idb(0x18538067), ...UNKNOWN,
    ...el(0x1549a966, el(0x2ad7b1, [0x0f, 0x42, 0x40])),
    ...el(0x1654ae6b, [...el(0xae, [...el(0xd7, [1]), ...el(0x83, [1])]), ...el(0xae, [...el(0xd7, [2]), ...el(0x83, [2])])]),
  ];
  const out = [...head];
  const offsets: number[] = [];
  for (const c of clusters) {
    offsets.push(out.length);
    out.push(...idb(0x1f43b675), ...UNKNOWN, ...el(0xe7, [(c.ms >> 8) & 0xff, c.ms & 0xff]));
    out.push(...el(0xa3, [0x82, 0, 0, 0x80, 1, 2, 3])); // audio block first (always "key")
    out.push(...el(0xa3, [0x81, 0, 0, c.key ? 0x80 : 0, ...new Array(300).fill(7)])); // video
    out.push(...el(0xa3, [0x81, 0, 10, 0, ...new Array(50).fill(9)]));
  }
  return { bytes: Uint8Array.from(out), offsets, head: head.length };
}

describe('WebM scanner (video look-back)', () => {
  test('finds the init segment and each cluster, its time and keyframe, however the chunks split', () => {
    const plan = [{ ms: 0, key: true }, { ms: 500, key: false }, { ms: 1000, key: false }, { ms: 2000, key: true }, { ms: 2500, key: false }];
    const w = fakeWebm(plan);
    for (const size of [1, 7, 64, 333, w.bytes.length]) {
      const s = new WebmScanner();
      for (let i = 0; i < w.bytes.length; i += size) s.push(w.bytes.subarray(i, i + size));
      expect(s.ready).toBe(true);
      expect(s.head.length).toBe(w.head);
      expect(s.clusters.map((c) => c.offset)).toEqual(w.offsets);
      expect(s.clusters.map((c) => c.ms)).toEqual(plan.map((p) => p.ms));
      expect(s.clusters.map((c) => c.key)).toEqual(plan.map((p) => p.key));
    }
  });
});

describe('VideoRing', () => {
  test('keeps whole keyframe-aligned clusters for N seconds, drops older ones, and cuts a file that starts at a keyframe', async () => {
    // a recorder that hands over a fake WebM half a second at a time: keyframe every 2 s
    const plan = Array.from({ length: 24 }, (_, i) => ({ ms: i * 500, key: i % 4 === 0 }));
    const w = fakeWebm(plan);
    const cuts = [0, ...w.offsets.slice(1), w.bytes.length];
    class FakeRecorder {
      static isTypeSupported = (t: string) => t === 'video/webm';
      state = 'inactive'; ondataavailable: ((e: { data: Blob }) => void) | null = null; onerror = null;
      private i = 0;
      start() { this.state = 'recording'; }
      requestData() { /* everything is already out */ }
      stop() { this.state = 'inactive'; }
      addEventListener() {}
      pump() { const a = cuts[this.i]!, b = cuts[++this.i]!; this.ondataavailable?.({ data: new Blob([w.bytes.slice(a, b)]) }); }
    }
    const g = globalThis as unknown as { MediaRecorder?: unknown };
    const before = g.MediaRecorder;
    g.MediaRecorder = FakeRecorder;
    try {
      const ring = new VideoRing({} as MediaStream, { seconds: 4 });
      expect(ring.start()).toBe(true);
      const rec = (ring as unknown as { rec: FakeRecorder }).rec;
      for (let i = 0; i < plan.length; i++) { rec.pump(); await (ring as unknown as { chain: Promise<void> }).chain; }
      // newest cluster 11.5 s; the newest keyframe at least 4 s older is 6 s (i = 12): everything before it is gone
      const held = (ring as unknown as { scanner: WebmScanner }).scanner.clusters;
      expect(held[0]!.ms).toBe(6000);
      expect(held[0]!.key).toBe(true);
      expect(ring.heldSeconds()).toBe(4);
      expect(ring.bytes).toBe(w.bytes.length - w.offsets[12]!);
      const blob = (await ring.capture(4))!;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      // head, then from the keyframe cluster at 8 s (the first keyframe within the last 4 s)
      expect(bytes.length).toBe(w.head + (w.bytes.length - w.offsets[16]!));
      expect([...bytes.subarray(0, w.head)]).toEqual([...w.bytes.subarray(0, w.head)]);
      expect([...bytes.subarray(w.head, w.head + 4)]).toEqual([0x1f, 0x43, 0xb6, 0x75]);
      // the byte cap wins over the window: keep at most ~3 clusters' worth
      const small = new VideoRing({} as MediaStream, { seconds: 60, maxBytes: (w.offsets[8]! - w.offsets[4]!) + 10 });
      small.start();
      const r2 = (small as unknown as { rec: FakeRecorder }).rec;
      for (let i = 0; i < plan.length; i++) { r2.pump(); await (small as unknown as { chain: Promise<void> }).chain; }
      expect(small.bytes).toBeLessThanOrEqual((w.offsets[8]! - w.offsets[4]!) + 10 + 1000);
      ring.stop();
      expect(ring.bytes).toBe(0);
    } finally { g.MediaRecorder = before; }
  });
});

describe('prefs', () => {
  test('capture: not allowed and every tool off by default; remembered; junk falls back; the store notifies', () => {
    const st = memStore();
    const d = defaultCapturePrefs();
    expect(loadCapturePrefs(st)).toEqual(d);
    expect(d.allowed).toBe(false);
    expect(d.tools).toEqual({});
    expect(d.whenHidden).toBe('stop');
    expect(toolOn(d, 'generate')).toBe(false);
    expect(midiOn(d)).toBe(false); // MIDI is kept only once capture is allowed
    const on = { ...d, allowed: true, tools: { generate: true, 'demo:fm': true }, seconds: 120 as const, whenHidden: 'keep' as const };
    saveCapturePrefs(on, st);
    expect(loadCapturePrefs(st)).toEqual(on);
    expect(toolOn(on, 'generate')).toBe(true);
    expect(toolOn(on, 'keys')).toBe(false);
    expect(toolOn({ ...on, allowed: false }, 'generate')).toBe(false); // the global switch wins
    expect(midiOn(on)).toBe(true);
    st.m.set(CAPTURE_PREFS_KEY, '{"seconds":45,"allowed":"yes","tools":{"BAD TOOL":true,"x":"on"}}');
    expect(loadCapturePrefs(st)).toEqual(d);
    st.m.set(CAPTURE_PREFS_KEY, '{broken');
    expect(loadCapturePrefs(st)).toEqual(d);
    let n = 0;
    const off = subscribeCapturePrefs(() => n++);
    reportListening('x', 1048576);
    expect(listening()).toEqual({ tools: ['x'], bytes: 1048576 });
    reportListening('x', null);
    expect(listening().tools).toEqual([]);
    off();
    expect(n).toBe(0);
  });

  test('MIDI input: remembered by name and id, picked again by id, then by name; missing until it is back', () => {
    const st = memStore();
    expect(loadMidiChoice(st)).toEqual({ listen: false, device: null });
    saveMidiChoice({ listen: true, device: { id: 'in-7', name: 'Arturia KeyStep' } }, st);
    const c = loadMidiChoice(st);
    expect(c).toEqual({ listen: true, device: { id: 'in-7', name: 'Arturia KeyStep' } });
    expect(resolveMidiChoice(c, [{ id: 'in-1', name: 'IAC', connected: true }, { id: 'in-7', name: 'Arturia KeyStep', connected: true }])).toEqual({ id: 'in-7', how: 'id' });
    expect(resolveMidiChoice(c, [{ id: 'in-9', name: 'Arturia KeyStep', connected: true }])).toEqual({ id: 'in-9', how: 'name' });
    expect(resolveMidiChoice(c, [{ id: 'in-7', name: 'Arturia KeyStep', connected: false }])).toEqual({ id: null, how: 'missing' });
    expect(resolveMidiChoice({ listen: true, device: null }, [])).toEqual({ id: null, how: 'all' });
    st.m.set(MIDI_CHOICE_KEY, '{"device":{"id":3}}');
    expect(loadMidiChoice(st)).toEqual({ listen: false, device: null });
  });
});

describe('Keep into the Library (built flavours)', () => {
  test('writes the sound, its .mid and sidecar under one stem the Library reads, never overwriting', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ozo-keep-test-'));
    try {
      const info = { tool: 'demo:fm', source: { id: 'fm', name: 'ziriz' }, preset: 'Glass Bell', key: 'B minor', tempo: 140, capturedAt: '2026-12-06T15:00:00', kind: 'capture', tags: ['capture', 'demo:fm', 'fm'] };
      expect(keepStem(info)).toBe('ziriz Glass Bell B minor 140bpm 2026-12-06 150000');
      const wav = encodeWav({ left: Float32Array.of(0.1), right: Float32Array.of(0.1), sampleRate: 48000 });
      const files = [{ name: 'x.wav', bytes: wav }, { name: 'x.mid', bytes: Uint8Array.of(1) }, { name: 'x.json', bytes: new TextEncoder().encode(JSON.stringify(info)) }];
      const a = keepCapture(files, info, dir);
      const b = keepCapture(files, info, dir);
      expect(a).toEqual(['ziriz Glass Bell B minor 140bpm 2026-12-06 150000.wav', 'ziriz Glass Bell B minor 140bpm 2026-12-06 150000.mid', 'ziriz Glass Bell B minor 140bpm 2026-12-06 150000.json']);
      expect(b[0]).toBe('ziriz Glass Bell B minor 140bpm 2026-12-06 150000 (2).wav');
      const side = JSON.parse(readFileSync(join(dir, a[2]!), 'utf8'));
      expect(side.tags).toEqual(['capture', 'demo:fm', 'fm']);
      expect(side.file).toBe(a[0]);
      expect(keepCapture([{ name: 'v.webm', bytes: Uint8Array.of(1) }], { tool: 'holo', source: { id: 'holo', name: 'Holo' }, capturedAt: '2026-12-06T15:00:00' }, dir)).toEqual(['Holo 2026-12-06 150000.webm', 'Holo 2026-12-06 150000.json']);
      expect(() => keepCapture([], info, dir)).toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('staging route', () => {
  const req = (url: string, h: Record<string, string> = {}) => new Request(url, { method: 'POST', headers: h });

  test('refuses anything that is not this machine', async () => {
    expect(fromThisMachine(req('http://127.0.0.1:5847/api/capture'), new URL('http://127.0.0.1:5847/api/capture'))).toBe(true);
    expect(fromThisMachine(req('http://localhost/api/capture', { origin: 'http://localhost:5847' }), new URL('http://localhost/api/capture'))).toBe(true);
    expect(fromThisMachine(req('http://127.0.0.1/api/capture', { origin: 'https://evil.example' }), new URL('http://127.0.0.1/api/capture'))).toBe(false);
    expect(fromThisMachine(req('http://192.168.1.5/api/capture'), new URL('http://192.168.1.5/api/capture'))).toBe(false);
    expect(fromThisMachine(req('http://127.0.0.1/api/capture', { host: 'ozo.example' }), new URL('http://127.0.0.1/api/capture'))).toBe(false);
    const routes = makeRoutes(() => ({ staging: '/nonexistent' }));
    const url = new URL('http://10.0.0.2/api/capture');
    const res = await routes({ req: req(url.href), url, p: url.pathname, q: url.searchParams, m: 'POST' });
    expect(res?.status).toBe(403);
    const other = new URL('http://127.0.0.1/api/other');
    expect(await routes({ req: req(other.href), url: other, p: other.pathname, q: other.searchParams, m: 'POST' })).toBeNull();
  });

  test('stages a capture with a new stg id and catalog row, the .mid and .json beside it, never overwriting', () => {
    const real = process.env.OZO_MUSIC_ROOT ? join(process.env.OZO_MUSIC_ROOT, 'Staging/stage.py') : '';
    if (!real || !existsSync(real)) return; // no project here: nothing to stage into
    const dir = mkdtempSync(join(tmpdir(), 'ozo-capture-test-'));
    try {
      const staging = join(dir, 'Staging');
      cpSync(real, join(staging, 'stage.py'));
      const wav = encodeWav({ left: Float32Array.of(0, 0.5), right: Float32Array.of(0, 0.5), sampleRate: 48000 });
      const mid = encodeMidi([{ t: 0, data: Uint8Array.of(0x90, 60, 100) }]);
      const info = { source: { id: 'fm', name: 'ziriz' }, preset: 'Glass Bell', capturedAt: '2026-12-06T15:00:00Z' };
      const files = [{ name: 'a.wav', bytes: wav }, { name: 'a.mid', bytes: mid }, { name: 'a.json', bytes: new TextEncoder().encode(JSON.stringify(info)) }];
      const a = stageCapture(files, info, { staging });
      const b = stageCapture(files, info, { staging });
      expect(a.id).toBe('stg-0001');
      expect(b.id).toBe('stg-0002');
      expect(a.files).toEqual(['Sounds/stg-0001 capture ziriz Glass Bell.wav', 'Sounds/stg-0001 capture ziriz Glass Bell.mid', 'Sounds/stg-0001 capture ziriz Glass Bell.json']);
      const csv = readFileSync(join(staging, 'catalog.csv'), 'utf8');
      expect(csv).toContain('stg-0001,sound,capture ziriz Glass Bell,Sounds/stg-0001 capture ziriz Glass Bell.wav,new');
      expect(csv).toContain('captured from ziriz by hand');
      expect(csv).toContain(',waiting,');
      expect(JSON.parse(readFileSync(join(staging, a.files[2]!), 'utf8')).stg).toBe('stg-0001');
      expect(readdirSync(join(staging, 'Sounds')).length).toBe(6);
      const midiOnly = stageCapture([{ name: 'b.mid', bytes: mid }], info, { staging });
      expect(midiOnly.files[0]).toMatch(/^Sounds\/stg-0003 .*\.mid$/);
      const video = stageCapture([{ name: 'v.webm', bytes: Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3) }, { name: 'v.json', bytes: new TextEncoder().encode('{}') }], { source: { id: 'holo', name: 'Holo' } }, { staging });
      expect(video.files).toEqual(['Sounds/stg-0004 capture Holo.webm', 'Sounds/stg-0004 capture Holo.json']);
      expect(readFileSync(join(staging, 'catalog.csv'), 'utf8')).toContain('stg-0004,sound,capture Holo,Sounds/stg-0004 capture Holo.webm,video');
      expect(() => stageCapture([{ name: 'c.json', bytes: new Uint8Array() }], info, { staging })).toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('is dev only: the server loads it under DEV, and pages reach it only behind __OZO_DEV__', () => {
    const server = readFileSync(join(import.meta.dir, '../../server/index.ts'), 'utf8');
    expect(server).toMatch(/const captureRoutes[^\n]*= DEV \? await import\('\.\.\/modules\/capture\/server'\) : null;/);
    expect(server).not.toMatch(/^import[^\n]*capture/m);
    const sinks = readFileSync(join(import.meta.dir, 'sinks.ts'), 'utf8');
    expect(sinks).toMatch(/if \(__OZO_DEV__\) return \[httpSink\('\/api\/capture'/);
    expect(sinks).toMatch(/if \(o\.staticSite\) return \[downloadSink/); // static public pages: download only
    // the core never imports the app
    for (const f of readdirSync(join(import.meta.dir, 'core'))) {
      const src = readFileSync(join(import.meta.dir, 'core', f), 'utf8');
      expect(src, f).not.toMatch(/from '\.\.\/|from "\.\.\/|react|maia-ui|__OZO_/);
    }
  });
});

describe('the floating tool\'s overview (6 Dec 2026)', () => {
  test('the tap folds what comes in into min/max columns and keeps the newest peak', async () => {
    const { PeakColumns, PEAKS_PER_SECOND } = await import('./core/tap-processor.js');
    expect(PEAKS_PER_SECOND).toBe(8);
    const c = new PeakColumns(4);
    c.add(Float32Array.from([0.1, -0.5, 0.2, 0.3, 0.9, 0, 0, 0]), Float32Array.from([0, 0, 0, 0.6, 0, -0.2, 0, 0]), 8);
    const out = c.take();
    expect(out.length).toBe(4);
    expect(out[0]).toBeCloseTo(-0.5); expect(out[1]).toBeCloseTo(0.6);
    expect(out[2]).toBeCloseTo(-0.2); expect(out[3]).toBeCloseTo(0.9);
    expect(c.last).toBeCloseTo(0.9);
    expect(c.take()).toEqual([]);
  });
  test('the main thread keeps them in a ring, oldest first', async () => {
    const { PeakRing, PEAKS_PER_SECOND } = await import('./core/session');
    const tap = await import('./core/tap-processor.js');
    expect(PEAKS_PER_SECOND).toBe(tap.PEAKS_PER_SECOND); // the two copies agree
    const r = new PeakRing(3);
    r.push([-0.1, 0.1, -0.2, 0.2]);
    expect(r.ordered().count).toBe(2);
    r.push([-0.3, 0.3, -0.4, 0.4]);
    const o = r.ordered();
    expect(o.count).toBe(3);
    expect([...o.hi.slice(0, 3)].map((x) => Math.round(x * 10) / 10)).toEqual([0.2, 0.3, 0.4]);
    r.clear(); expect(r.ordered().count).toBe(0);
  });
  test('a session with no buffer has no overview and no level', () => {
    const s = new CaptureSession();
    expect(s.overview()).toBeNull();
    expect(s.level()).toBe(0);
    expect(s.overviewCapacity()).toBe(1);
  });
});
