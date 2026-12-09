// Streams cockpit “Hear it here”: zero-delay program-bus monitor — the same limiter → speakers tap as classic
// Broadcast Hear it here, fed by the virtual stream page that also feeds RTMP. Not HLS, not kekek-only.
import { jamLocalEnabled } from '../../../../modules/kekek/jamSound';
import { jamRelay } from '../../../../modules/kekek/airTx';
import { post } from '../../../api';

const ON_KEY = 'ozo.streams.hearItHere:on';
const VOL_KEY = 'ozo.streams.hearItHere:volume';

type Store = {
  on: boolean;
  volume: number;
  streamId: string | null;
  why: string | null;
  starting: Promise<void> | null;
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
  subs: new Set(),
  v: 0,
});
const bump = () => { store.v++; for (const f of [...store.subs]) f(); };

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

export const streamHear = {
  subscribe(f: () => void): () => void { store.subs.add(f); return () => { store.subs.delete(f); }; },
  version: (): number => store.v,
  get: () => ({ on: store.on, volume: store.volume, station: store.streamId, streamId: store.streamId, why: store.why }),
  setVolume(v: number): void {
    store.volume = Math.max(0, Math.min(1, v));
    try { localStorage.setItem(VOL_KEY, String(store.volume)); } catch { /* private mode */ }
    // Page monitor level is fixed in applyMonitor; volume is remembered for a later page hook / unmuted session.
    bump();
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
        // Vite middleware: unmute the stream browser (same ingest token) and tip monitor=1 — no 47137 restart.
        const r = await fetch(`/api/streams/${encodeURIComponent(id)}/hear`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ on: true, volume: store.volume }),
        });
        const body = await r.json().catch(() => ({})) as { error?: string; say?: string };
        if (!r.ok) throw new Error(body.error ?? `Hear it here failed (${r.status})`);
        // Station flag so a page that already had monitor wiring picks up the flip on its next screen poll.
        await post('/api/broadcast/monitor', { on: true }).catch(() => {});
        store.on = true;
        store.why = null;
        // Program bus already carries jam once. hear=bus: no local kekek, no jam→speakers tap (Keys on stream stays).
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
  stop(): void {
    const id = store.streamId;
    store.on = false;
    store.why = null;
    try { localStorage.setItem(ON_KEY, '0'); } catch { /* private mode */ }
    if (id) {
      void fetch(`/api/streams/${encodeURIComponent(id)}/hear`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ on: false }),
      }).catch(() => {});
    }
    void post('/api/broadcast/monitor', { on: false }).catch(() => {});
    // Back to interactive kekek default (Keys on stream overlay unchanged).
    const air = jamRelay.get();
    if (air?.opts.hear === 'bus') air.setOpts({ hear: 'local' });
    bump();
  },
  toggle(): void {
    if (store.on) streamHear.stop();
    else void streamHear.start();
  },
};
