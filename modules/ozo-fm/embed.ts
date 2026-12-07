// ozo fm's music engine, embeddable: music only (no page, no overlays, no Holo, no fetches). A host page makes its
// own AudioContext (in a user gesture) and calls start(ctx, out); the engine plays into `out` and never touches the
// host's context otherwise. Built by `bun run build:fm-engine` into dist/fm-engine: fm-engine.js plus its AudioWorklet
// and lazy-loaded engine files under assets/, all loaded from the same folder (relative to fm-engine.js).
import { FmRadio } from './engine';
import { PlaylistPlayer, SHIPPED_PLAYLISTS } from './playlists';
import { StationDriver, nowLine, stationSchedule } from './stations';
import type { Balab } from '../master/balab';
import type { HeadroomMode } from './headroom';

export interface Now { genre: string; blend: string; key: string; bpm: number; bar: number; layers: string }

export interface Player {
  /** Fades out over a quarter second (no click) and stops scheduling. start() again with a new call. */
  stop(): void;
  setVolume(v: number): void;
  /** Called when what is playing changes (genre, blend, key or tempo), and once at once. Returns an unsubscribe. */
  onNow(cb: (now: Now) => void): () => void;
  /** The engine's output, after its limiter (an AnalyserNode, fftSize 4096): read it for meters or bars. */
  readonly analyser: AnalyserNode;
  /** Move through the genre map yourself (0..1 each; stops auto travel), or hand it back to auto travel. */
  setPuck(x: number, y: number): void;
  setTravel(on: boolean): void;
  /** Atmosphere: 0 none, 1 some, 2 lots. */
  setAtmos(level: 0 | 1 | 2): void;
  /** Play one of the station's playlists by id (null: back to the free wander). False if there is no such playlist. */
  playPlaylist(id: string | null): boolean;
  /** Tune to a synced station by id (stations.ts: the same stop and bar as every listener), or null for the free
   *  wander. False if there is no such synced station. */
  playStation(id: string | null): boolean;
  /** The synced station's now-playing line ("<blend> · bar 3 of 32 · next: <blend> in 1:04"), null when none. */
  stationNow(): string | null;
  /** The master (balab): its meter() gives loudness and true peak. */
  readonly balab: Balab | null;
  /** The scheduler's headroom (how far ahead it writes notes; headroom.ts): set the listener's mode, read what it is doing. */
  setHeadroom(mode: HeadroomMode): void;
  headroom(): { mode: HeadroomMode; ahead: number; level: number; steps: number; late: number; behind: number };
}

export interface StartOptions {
  seed?: number;
  volume?: number;
  /** Loudness the master (balab) steers to, LUFS: -16 for web demos (the default here), -14 on the fm page. */
  target?: number;
  /** Atmosphere: 0 none, 1 some (default), 2 lots. */
  atmos?: 0 | 1 | 2;
  /** A playlist id to start on (see playlists.json). */
  playlist?: string;
  /** A synced station to start on (stations.ts); joins where the shared clock is. */
  station?: string;
}

export async function start(ctx: AudioContext, out: AudioNode, o: StartOptions = {}): Promise<Player> {
  const sched0 = o.station ? stationSchedule(o.station) : null;
  const radio = new FmRadio(sched0?.seed ?? o.seed);
  radio.attach(ctx, out);
  radio.setTarget(o.target ?? -16);
  if (o.atmos !== undefined) radio.setAtmos(o.atmos);
  radio.setVolume(o.volume ?? 0.8);
  // A station joins before the first note (its stop's parts from the right phrase), then plays.
  let early: StationDriver | null = null;
  if (sched0) { early = new StationDriver(radio, sched0); early.tune(); }
  await radio.play();
  const subs = new Set<(n: Now) => void>();
  let last = '';
  const now = (): Now => { const s = radio.state(); return { genre: s.genre, blend: s.blend, key: s.key, bpm: s.tempo, bar: s.bar, layers: s.layers }; };
  const timer = setInterval(() => {
    if (!subs.size) return;
    const n = now(), k = `${n.blend}|${n.key}|${n.bpm}`;
    if (k !== last) { last = k; for (const cb of subs) cb(n); }
  }, 250);
  let list: PlaylistPlayer | null = null;
  let station: StationDriver | null = early;
  const playStation = (id: string | null): boolean => {
    const sc = id ? stationSchedule(id) : null;
    if (id && !sc) return false;
    list?.stop(); list = null; station?.stop(); station = null;
    if (!sc) { radio.setTravel(true); return true; }
    station = new StationDriver(radio, sc);
    station.tune();
    return true;
  };
  const playPlaylist = (id: string | null): boolean => {
    list?.stop(); list = null; station?.stop(); station = null;
    if (id === null) { radio.setTravel(true); return true; }
    const pl = SHIPPED_PLAYLISTS.find((p) => p.id === id);
    if (!pl) return false;
    list = new PlaylistPlayer(radio, pl);
    void list.start();
    return true;
  };
  if (o.playlist) playPlaylist(o.playlist);
  const listTimer = setInterval(() => { list?.tick(); station?.tick(); }, 1000);
  return {
    stop: () => { clearInterval(timer); clearInterval(listTimer); subs.clear(); list?.stop(); radio.stop(); },
    setAtmos: (l) => radio.setAtmos(l),
    playPlaylist,
    playStation,
    stationNow: () => (station ? nowLine(station.position()) : null),
    balab: radio.audio().balab,
    setHeadroom: (m) => radio.setHeadroomMode(m),
    headroom: () => { const h = radio.headroom; return { mode: h.mode, ahead: h.ahead, level: h.level, steps: h.steps, late: h.late, behind: radio.stats().behind }; },
    setVolume: (v) => radio.setVolume(v),
    onNow: (cb) => { subs.add(cb); cb(now()); return () => subs.delete(cb); },
    analyser: radio.output!,
    setPuck: (x, y) => radio.setPuck(x, y),
    setTravel: (on) => radio.setTravel(on),
  };
}
