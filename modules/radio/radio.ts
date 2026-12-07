// The studio's radio: ozo fm as background music while you explore the synths, through the embeddable engine
// (ozo-fm/embed.ts). One radio for the whole page, so it carries on across the studio's pages (the hash router keeps
// this module alive). It publishes its key to nowKey (kekek follows it) and its AudioContext as the jam host (kekek
// plays in the same context). No React here; RadioPanel.tsx is the controls.
import { jamHost, nowKey } from '../kekek/nowKey';
import type { Player } from '../ozo-fm/embed';

/** A station: one of ozo fm's synced stations (the same stop and bar as every listener; deep-and-dubby is the
 *  default), the free wander, one of fm's playlists, or one genre held on the map. */
export interface Station { id: string; label: string; kind: 'synced' | 'wander' | 'playlist' | 'genre'; x?: number; y?: number }
/** The default: ozo fm's Deep and dubby station (the fm-stations Parcel: "the studio's default background"). */
export const DEFAULT_STATION = 'station:deep-and-dubby';
const DEFAULT_LIST: Station[] = [{ id: DEFAULT_STATION, label: 'Station · Deep and dubby', kind: 'synced' }, { id: 'wander', label: 'Wander (the whole map)', kind: 'wander' }];
export interface RadioState { on: boolean; paused: boolean; busy: boolean; station: string; volume: number; now: string; error: string | null; /** The browser is holding the sound back (the AudioContext is not running although the radio is on and not paused). */ blocked?: boolean }

type Listener = () => void;
interface Inner { s: RadioState; subs: Set<Listener>; ctx: AudioContext | null; player: Player | null; stations: Station[] }
const G = globalThis as unknown as { __ozoRadio?: Inner };
const VOL_KEY = 'ozo.radio.volume', ST_KEY = 'ozo.radio.station';
const read = (k: string): string | null => { try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return null; } };
const write = (k: string, v: string) => { try { globalThis.localStorage?.setItem(k, v); } catch { /* private mode */ } };
const inner: Inner = (G.__ozoRadio ??= {
  s: { on: false, paused: false, busy: false, station: read(ST_KEY) ?? DEFAULT_STATION, volume: Number(read(VOL_KEY) ?? 0.5), now: '', error: null },
  subs: new Set(), ctx: null, player: null, stations: DEFAULT_LIST,
});
const set = (p: Partial<RadioState>) => { inner.s = { ...inner.s, ...p }; for (const f of inner.subs) f(); };

/** Stations: fm's synced stations first, then the wander, fm's shipped playlists and its genres (loaded on demand,
 *  so the page pays nothing first). */
async function loadStations(): Promise<Station[]> {
  const [{ SHIPPED_PLAYLISTS }, { GENRES }, { SYNCED }] = await Promise.all([import('../ozo-fm/playlists'), import('../ozo-fm/genres'), import('../ozo-fm/stations')]);
  return [
    ...SYNCED.map((s) => ({ id: `station:${s.id}`, label: `Station · ${s.title}`, kind: 'synced' as const })),
    { id: 'wander', label: 'Wander (the whole map)', kind: 'wander' },
    ...SHIPPED_PLAYLISTS.map((p) => ({ id: `list:${p.id}`, label: `Playlist · ${p.title}`, kind: 'playlist' as const })),
    ...GENRES.map((g) => ({ id: `genre:${g.id}`, label: `Genre · ${g.label}`, kind: 'genre' as const, x: g.x, y: g.y })),
  ];
}

const syncedId = (id: string): string | null => (id.startsWith('station:') ? id.slice(8) : null);
const titleOf = (id: string): string => inner.stations.find((s) => s.id === id)?.label.replace(/^Station · /, '') ?? '';

function tune(p: Player, id: string): void {
  const st = inner.stations.find((s) => s.id === id) ?? inner.stations[0]!;
  if (st.kind === 'synced') { if (!p.playStation(syncedId(st.id))) p.playStation(null); }
  else if (st.kind === 'playlist') { if (!p.playPlaylist(st.id.slice(5))) p.playPlaylist(null); }
  else { p.playPlaylist(null); if (st.kind === 'genre') p.setPuck(st.x!, st.y!); else p.setTravel(true); }
}

/** A context the browser leaves suspended (autoplay rules, a webview, a device change) looks like "playing" but is
 *  silent. Watch its state: show it, and let the next click, tap or key press start it. */
let watching: AudioContext | null = null;
function watchBlocked(ctx: AudioContext): void {
  if (watching === ctx) return;
  watching = ctx;
  const check = () => set({ blocked: inner.s.on && !inner.s.paused && ctx.state !== 'running' });
  ctx.addEventListener('statechange', check);
  const nudge = () => { if (inner.s.on && !inner.s.paused && ctx.state !== 'running') void ctx.resume().then(check, check); };
  for (const ev of ['pointerdown', 'keydown'] as const) globalThis.addEventListener?.(ev, nudge, { capture: true });
  setTimeout(check, 1500);
}

const HEAD_KEY = 'ozo.radio.headroom';
type Head = 'low' | 'balanced' | 'safe';
const readHead = (): Head => { const v = read(HEAD_KEY); return v === 'low' || v === 'safe' ? v : 'balanced'; };

export const radio = {
  /** The scheduler headroom mode (ozo-fm/headroom.ts): how far ahead the radio writes notes; remembered. */
  headroomMode: (): Head => readHead(),
  setHeadroom(m: Head): void { write(HEAD_KEY, m); inner.player?.setHeadroom(m); set({}); },
  /** What the scheduler is doing now (null while the radio is off). */
  headroom: () => inner.player?.headroom() ?? null,
  get: (): RadioState => inner.s,
  /** The radio's AudioContext once it has played (the global transport matches it to its source). */
  context: (): AudioContext | null => inner.ctx,
  subscribe(f: Listener): () => void { inner.subs.add(f); return () => { inner.subs.delete(f); }; },
  stations: (): Station[] => inner.stations,
  /** Load the full station list now (no sound: the picker shows every station before the first Play). */
  async loadStations(): Promise<void> { if (inner.stations.length > DEFAULT_LIST.length) return; inner.stations = await loadStations(); set({}); },
  /** Play (from a click: browsers need a gesture), or carry on after a pause. */
  async play(): Promise<void> {
    if (inner.s.busy) return;
    if (inner.player && inner.ctx) { await inner.ctx.resume(); set({ paused: false, blocked: inner.ctx.state !== 'running' }); return; }
    set({ busy: true, error: null });
    try {
      const ctx = (inner.ctx ??= new AudioContext({ latencyHint: 'playback' }));
      void ctx.resume();
      jamHost.set(ctx);
      const [{ start }, stations] = await Promise.all([import('../ozo-fm/embed'), loadStations()]);
      inner.stations = stations;
      // A synced station joins before its first note (the clock's stop and phrase); anything else tunes after.
      const synced = syncedId(inner.s.station);
      const p = await start(ctx, ctx.destination, { volume: inner.s.volume, target: -16, ...(synced ? { station: synced } : {}) });
      inner.player = p;
      p.setHeadroom(readHead());
      if (!synced) tune(p, inner.s.station);
      watchBlocked(ctx);
      p.onNow((n) => { nowKey.publish('radio', n.key); const t = syncedId(inner.s.station) ? `${titleOf(inner.s.station)} · ` : ''; set({ now: `${t}${n.genre} · ${n.key} · ${n.bpm} BPM` }); });
      set({ on: true, paused: false, busy: false });
    } catch (e) {
      set({ busy: false, error: `The radio did not start: ${(e as Error).message}` });
    }
  },
  /** Pause where it is (the context sleeps; play carries on from there). */
  async pause(): Promise<void> {
    if (!inner.ctx || !inner.player) return;
    await inner.ctx.suspend();
    nowKey.publish('radio', null);
    set({ paused: true, blocked: false });
  },
  toggle(): Promise<void> { return inner.s.on && !inner.s.paused ? radio.pause() : radio.play(); },
  /** Turn it off: fades out and lets the engine go. */
  stop(): void {
    inner.player?.stop(); inner.player = null;
    nowKey.publish('radio', null);
    set({ on: false, paused: false, now: '' });
  },
  /** A synced station's now-playing line ("<blend> · bar 3 of 32 · next: … in 1:04"), null otherwise. */
  stationNow: (): string | null => (inner.s.on && syncedId(inner.s.station) ? inner.player?.stationNow() ?? null : null),
  setStation(id: string): void { write(ST_KEY, id); set({ station: id }); if (inner.player) tune(inner.player, id); },
  setVolume(v: number): void { write(VOL_KEY, String(v)); set({ volume: v }); inner.player?.setVolume(v); },
};
