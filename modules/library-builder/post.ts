// bilib's finishing, in plain TypeScript (runs in a Worker and in tests): one-shots trimmed and faded, loops cut
// bar-exact with the tail folded back onto the start so they repeat without a gap, beds faded in and out, FX run
// through kerek's stage rack with a nobon transition, then normalised and written as WAV, .mid and the sidecar.
import { encodeMidi, encodeWav, normalise, trimSilence, type TimedMidi } from '../capture/core';
import { effectByType } from '../fx/effects/index';
import { RackHost } from '../fx/host';
import { stageMacros, stageRack } from '../fx/macro';
import { measure, tagsFrom, type Audio } from './measure';
import { noteName } from './plan';
import type { BuiltItem, ItemSpec, Sidecar } from './types';

export const LICENCE_LINE = 'Made with ozo from its own engines; no outside audio. Yours to use, change and release, royalty free.';

/** Linear fades in place (ms). */
export function fade(a: Audio, inMs: number, outMs: number): void {
  const fi = Math.min(a.left.length, Math.round((inMs / 1000) * a.sampleRate)), fo = Math.min(a.left.length, Math.round((outMs / 1000) * a.sampleRate));
  for (const c of [a.left, a.right]) {
    for (let i = 0; i < fi; i++) c[i]! *= i / fi;
    for (let i = 0; i < fo; i++) c[c.length - 1 - i]! *= i / fo;
  }
}

/** Cut to exactly `frames` and add what rings past the end onto the start (a seamless loop), then a 2 ms seam fade. */
export function foldLoop(a: Audio, frames: number): Audio {
  const out = (c: Float32Array) => {
    const o = new Float32Array(frames);
    for (let i = 0; i < c.length; i++) o[i % frames]! += c[i]!;
    return o;
  };
  return { left: out(a.left), right: out(a.right), sampleRate: a.sampleRate };
}

/** Exact frames for `bars` of 4/4 at `bpm`. */
export const loopFrames = (bars: number, bpm: number, fs: number) => Math.round((bars * 4 * 60 * fs) / bpm);

/** Run a nobon transition over the audio through kerek's stage rack (pure DSP, block by block). */
export function nobonFx(a: Audio, kind: 'riser' | 'impact' | 'downlifter', bpm: number): Audio {
  const host = new RackHost(a.sampleRate);
  host.handle({ t: 'load', rack: stageRack(effectByType) }, 0);
  host.handle({ t: 'clock', bpm, beat: 0, frame: 0 }, 0);
  host.handle({ t: 'macros', state: { version: 1, macros: stageMacros() } }, 0);
  const beats = (a.left.length / a.sampleRate) * (bpm / 60);
  if (kind === 'riser') host.handle({ t: 'ramp', id: 'riser', from: 0, to: 1, start: 0, end: beats, shape: 'exp' }, 0);
  else if (kind === 'downlifter') host.handle({ t: 'ramp', id: 'filter-drop', from: 0, to: 1, start: 0, end: beats, shape: 'linear' }, 0);
  else host.handle({ t: 'macro', id: 'washout', v: 0.7 }, 0);
  const l = a.left.slice(), r = a.right.slice(), B = 128;
  for (let i = 0; i < l.length; i += B) {
    const n = Math.min(B, l.length - i);
    host.process(l.subarray(i, i + n), r.subarray(i, i + n), n, i);
  }
  // Risers also swell in level.
  if (kind === 'riser') for (const c of [l, r]) for (let i = 0; i < c.length; i++) c[i]! *= (0.15 + 0.85 * (i / c.length) ** 2);
  return { left: l, right: r, sampleRate: a.sampleRate };
}

/** Shape a raw render the way its spec says. Returns a fresh buffer. */
export function finish(raw: Audio, s: ItemSpec): Audio {
  let a: Audio = { left: raw.left.slice(), right: raw.right.slice(), sampleRate: raw.sampleRate };
  if (s.fx) a = nobonFx(a, s.fx, s.tempo ?? 120);
  if (s.finish === 'loop' && s.tempo && s.bars) {
    a = foldLoop(a, loopFrames(s.bars, s.tempo, a.sampleRate));
    if (s.fx || s.bed) fade(a, 5, 5);
  } else if (s.finish === 'bed') {
    fade(a, 400, 1500);
  } else {
    const t = trimSilence(a, { thresholdDb: -60, prerollMs: 0, tailMs: 120 });
    if (t) a = { left: t.left, right: t.right, sampleRate: t.sampleRate };
    fade(a, 1, 30);
  }
  normalise(a, s.finish === 'oneshot' ? -1 : -1.5);
  return a;
}

/** The .mid of what was played (none for beds without notes). */
export function midiOf(s: ItemSpec): Uint8Array | null {
  if (!s.notes.length || s.category === 'drum-hit' || s.fx === 'impact') return null;
  const ch = s.engine === 'drums' ? 9 : 0;
  const ev: TimedMidi[] = [];
  for (const n of s.notes) {
    ev.push({ t: n.t, data: Uint8Array.from([0x90 | ch, n.note & 127, Math.max(1, Math.round(n.vel * 127))]) });
    ev.push({ t: n.t + n.dur, data: Uint8Array.from([0x80 | ch, n.note & 127, 0]) });
  }
  return encodeMidi(ev, { bpm: s.tempo ?? 120, name: s.name });
}

export function sidecarOf(s: ItemSpec, m: ReturnType<typeof measure>, tags: string[], createdAt: string): Sidecar {
  return {
    kind: 'ozo-library-item', version: 1, app: 'ozo', builder: 'bilib', id: s.id, name: s.name, category: s.category,
    engine: s.engine, engineName: s.engineName, preset: s.preset, seed: s.seed, vary: s.vary, ...(s.parent ? { parent: s.parent } : {}),
    key: s.key, rootNote: s.rootNote, noteName: s.rootNote != null ? noteName(s.rootNote) : null, tempo: s.tempo, bars: s.bars, genre: s.genre,
    tags, loudness: { lufs: m.lufs, peakDb: m.peakDb }, measure: m,
    provenance: {
      madeWith: [`ozo ${s.engineName} (${s.engine})`, ...(s.fx ? ['ozo kerek (fx rack)', `ozo nobon (${s.fx})`] : []), 'ozo bilib (library builder)'],
      sources: [], spec: s, licence: LICENCE_LINE, createdAt,
    },
  };
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Raw render to finished item: shape, measure, tag, encode. `createdAt` is kept out of the WAV, so the audio's hash
 *  depends on the spec alone. */
export async function build(raw: Audio, s: ItemSpec, createdAt = new Date().toISOString()): Promise<BuiltItem> {
  const a = finish(raw, s);
  const m = measure(a);
  const tags = tagsFrom(m, s);
  const wav = encodeWav(a, 24);
  return { spec: s, measure: m, tags, wav, mid: midiOf(s), sidecar: sidecarOf(s, m, tags, createdAt), hash: await sha256(wav) };
}
