// Streams cockpit “Hear it here”: program-bus monitor via the virtual stream’s **headless** browser.
// That process is the speaker path (same mix as RTMP). Quitting cockpit / starfield / windowed browsers leaves
// it playing — intended. Off / mute relaunches that browser with --mute-audio (Vite /api/streams/:id/hear).
import { jamLocalEnabled } from '../../../../modules/kekek/jamSound';
import { jamRelay } from '../../../../modules/kekek/airTx';

const ON_KEY = 'ozo.streams.hearItHere:on';
const VOL_KEY = 'ozo.streams.hearItHere:volume';

type Store = {
  on: boolean;
  volume: number;
  streamId: string | null;
  why: string | null;
  starting: Promise<void> | null;
  stopping: Promise<void> | null;
  subs: Set<() => void>;
  v: number;
};
const G = globalThis as unknown as { __ozoStreamHear?: Store };
const readVol = (): number => {
  try {
    const n = Number(localStorage.getItem(VOL_KEY));
    if (Number.isFinite(n) && n >= 0 && n <= 1) return n;
  } catch { /* private mode */ }
  return 0.8;
};
const store: Store = (G.__ozoStreamHear ??= {
  on: false,
  volume: readVol(),
  streamId: null,
  why: null,
  starting: null,
  stopping: null,
  subs: new Set(),
  v: 0,
});
const bump = () => { store.v++; for (const f of [...store.subs]) f(); };
const isMutedVol = (v: number) => v <= 0.001;

/** First running stream id (program out lives on that page). */
export function streamIdFromRows(rows: readonly { spec: { id: string }; status: unknown }[] | undefined): string | null {
  for (const r of rows ?? []) {
    if (r.status && typeof r.spec.id === 'string' && /^[a-z0-9-]{1,24}$/.test(r.spec.id)) return r.spec.id;
  }
  return null;
}

/** @deprecated use streamIdFromRows — kept for older call sites during the HLS → program-bus switch */
export const radioFromRows = (rows: readonly { spec: { id?: string; radio?: string | null }; status: unknown }[] | undefined): string | null =>
  streamIdFromRows(rows as { spec: { id: string }; status: unknown }[] | undefined);

async function postHear(id: string, on: boolean): Promise<void> {
  const r = await fetch(`/api/streams/${encodeURIComponent(id)}/hear`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ on, volume: store.volume }),
  });
  const body = await r.json().catch(() => ({})) as { error?: string };
  if (!r.ok) throw new Error(body.error ?? `Hear it here failed (${r.status})`);
}

export const streamHear = {
  subscribe(f: () => void): () => void { store.subs.add(f); return () => { store.subs.delete(f); }; },
  version: (): number => store.v,
  get: () => ({ on: store.on, volume: store.volume, station: store.streamId, streamId: store.streamId, why: store.why }),
  setVolume(v: number): void {
    const prev = store.volume;
    const next = Math.max(0, Math.min(1, v));
    store.volume = next;
    try { localStorage.setItem(VOL_KEY, String(store.volume)); } catch { /* private mode */ }
    bump();
    // Volume 0 mutes the headless browser; leaving 0 while Hear is on unmutes again (no relaunch on every drag tick).
    if (store.on && store.streamId && isMutedVol(prev) !== isMutedVol(next)) {
      void postHear(store.streamId, !isMutedVol(next)).catch((e) => {
        store.why = e instanceof Error ? e.message : 'volume mute failed';
        bump();
      });
    }
  },
  setStation(id: string | null): void { streamHear.setStream(id); },
  setStream(id: string | null): void {
    if (store.streamId === id) return;
    store.streamId = id;
    if (store.on && id) void streamHear.start();
    else if (store.on && !id) { store.why = 'No running stream to monitor'; store.on = false; bump(); }
    else bump();
  },
  async start(): Promise<void> {
    if (store.starting) return store.starting;
    store.starting = (async () => {
      const id = store.streamId;
      if (!id) { store.on = false; store.why = 'No running stream to monitor'; bump(); return; }
      try {
        // Unmute headless stream browser + monitor=1. Not cockpit tabs; no 47137 restart.
        await postHear(id, true);
        store.on = true;
        store.why = null;
        jamRelay.get()?.setOpts({ hear: 'bus' });
        jamLocalEnabled(false);
        try { localStorage.setItem(ON_KEY, '1'); } catch { /* private mode */ }
      } catch (e) {
        store.on = false;
        store.why = e instanceof Error ? e.message : 'Hear it here failed';
      }
      bump();
    })().finally(() => { store.starting = null; });
    return store.starting;
  },
  /** Awaited: must actually mute the headless browser; UI stays on if mute fails so the owner knows audio is still up. */
  async stop(): Promise<void> {
    if (store.stopping) return store.stopping;
    store.stopping = (async () => {
      const id = store.streamId;
      try { localStorage.setItem(ON_KEY, '0'); } catch { /* private mode */ }
      if (id) {
        try {
          await postHear(id, false);
        } catch (e) {
          store.why = e instanceof Error ? e.message : 'Hear off failed — headless browser may still be playing';
          bump();
          return;
        }
      }
      store.on = false;
      store.why = null;
      const air = jamRelay.get();
      if (air?.opts.hear === 'bus') air.setOpts({ hear: 'local' });
      bump();
    })().finally(() => { store.stopping = null; });
    return store.stopping;
  },
  toggle(): void {
    if (store.on) void streamHear.stop();
    else void streamHear.start();
  },
};
