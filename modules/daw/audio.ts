// senes in the browser: each track plays its Instruments engine (getEngine: the same shared instance the Instruments
// page and Keys use, on the bus as inst:<id> when the bus flag is on, with space and the FX rack it already carries).
// The transport's time base is performance.now() seconds; each note is mapped onto its engine's own AudioContext clock
// at the moment it is sent (engines may each have their own context), or played on a timer for engines without one.
import { engineTarget, type NoteTarget } from '../sequencer';
import { getEngine } from '../instruments/registry';
import type { Playable } from '../instruments/types';
import { punup } from '../mess/store';
import type { DawSong } from './song';
import { DawTransport } from './transport';

export const perfNow = (): number => performance.now() / 1000;

/** A note target for one engine on the transport's time base. Exported for tests. */
export function mappedTarget(engine: Pick<Playable, 'noteOn' | 'noteOff' | 'allOff'> & { context?: AudioContext | null }, now: () => number): NoteTarget {
  if (!engine.context) return engineTarget(engine as Playable, { timed: false, now });
  const map = (at: number) => engine.context!.currentTime + Math.max(0, at - now());
  return {
    noteOn: (note, vel, at) => engine.noteOn(note, vel, map(at)),
    noteOff: (note, at) => engine.noteOff(note, map(at)),
    allOff: () => engine.allOff(),
  };
}

export interface DawRig {
  transport: DawTransport;
  engines: (Playable | null)[];
  /** Load every engine and start audio. Call from a click or key press. */
  start(): Promise<void>;
  /** Track level 0..1 from its engine's analyser (shared engines read the same). */
  level(t: number): number;
  dispose(): void;
}

const G = globalThis as unknown as { __ozoDaw?: DawRig };

/** One rig for the page (kept on globalThis so a hot update keeps playing). */
export function dawRig(song: DawSong): DawRig {
  if (G.__ozoDaw) return G.__ozoDaw;
  const engines: (Playable | null)[] = song.tracks.map(() => null);
  const targets: NoteTarget[] = song.tracks.map((_, t) => ({
    noteOn: (n, v, at) => tgt[t]?.noteOn(n, v, at),
    noteOff: (n, at) => tgt[t]?.noteOff(n, at),
    allOff: () => tgt[t]?.allOff?.(),
  }));
  const tgt: (NoteTarget | null)[] = song.tracks.map(() => null);
  const transport = new DawTransport({ song, now: perfNow, target: (t) => targets[t]! });
  const buf = new Float32Array(1024);
  let started: Promise<void> | null = null;
  // Track volume and preset live on the transport (shared with a second window); apply changes to the engines.
  const applied: { vol: number; preset: string }[] = song.tracks.map((tr) => ({ vol: -1, preset: tr.preset }));
  const apply = () => {
    transport.song.tracks.forEach((tr, t) => {
      const e = engines[t];
      if (!e) return;
      const a = applied[t]!;
      const v = transport.volume[t] ?? 0.8;
      if (v !== a.vol) { e.setVolume(v); a.vol = v; }
      if (tr.preset !== a.preset) { try { e.loadPreset(tr.preset); } catch { /* not one of its presets */ } a.preset = tr.preset; }
    });
  };
  transport.subscribe(apply);
  const offPunup = punup.setTransport('daw', () => (transport.running ? { running: true, bpm: transport.song.bpm, beat: Math.max(0, transport.beatNow()) } : null));
  const rig: DawRig = {
    transport,
    engines,
    start() {
      started ??= Promise.all(song.tracks.map(async (tr, t) => {
        const e = await getEngine(tr.instrument);
        e.start();
        await e.ready;
        try { e.loadPreset(tr.preset); } catch { /* the engine's default stays */ }
        // dusud is silent until its grains have a source: start the engine the song names as its feed
        const feeding = e as Playable & { startFeed?: (i: number) => Promise<void>; source?: { kind: string } };
        if (tr.feed != null && feeding.startFeed && feeding.source?.kind !== 'engine') await feeding.startFeed(tr.feed).catch(() => {});
        // the song's own tweaks to its preset
        const tune = e as Playable & { setParam?: (id: string, v: number) => void };
        if (tr.params && tune.setParam) for (const [id, v] of Object.entries(tr.params)) tune.setParam(id, v);
        engines[t] = e;
        tgt[t] = mappedTarget(e, perfNow);
      })).then(() => { applied.forEach((a) => { a.vol = -1; }); apply(); });
      return started;
    },
    level(t) {
      const a = engines[t]?.analyser;
      if (!a) return 0;
      const n = Math.min(buf.length, a.fftSize);
      a.getFloatTimeDomainData(buf.subarray(0, n));
      let s = 0;
      for (let i = 0; i < n; i++) s += buf[i]! * buf[i]!;
      return Math.min(1, Math.sqrt(s / n) * 3);
    },
    dispose() {
      transport.stop();
      offPunup();
      G.__ozoDaw = undefined;
    },
  };
  G.__ozoDaw = rig;
  return rig;
}
