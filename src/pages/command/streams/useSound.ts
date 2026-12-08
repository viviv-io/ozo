// The stream's sound as the cockpit sees it (modules/broadcast/sound.ts): GET /api/broadcast/sound, and POST with a
// partial patch the server merges. Moves show at once and are sent after a short pause (a fader drag is one request,
// not fifty). While the API is missing (404) or the server is away, it shows defaultSound() and says "not connected".
// Also the lead voices (GET /api/broadcast/sound/voices, else leadPick's own list), the engines' meters (GET
// /api/broadcast/sound/meters, none when it is missing) and the liked mixes (GET /api/broadcast/sound/likes).
import { useCallback, useEffect, useRef, useState } from 'react';
import { defaultSound, mergeSound, readLike, readSound, type SoundLike, type StreamSound } from '../../../../modules/broadcast/sound';
import { ENGINE_LABEL, voiceCatalog, voiceName } from '../../../../modules/ozo-fm/leadPick';

export interface LeadOption { id: string; name: string; engine: string }
export type Meters = Record<string, { rms: number; peak: number }>;
/** Deep partial: the cockpit sends only what moved. */
export type SoundPatch = Partial<Record<keyof StreamSound, unknown>>;

const BASE = '/api/broadcast/sound';
/** leadPick's voices, with pipip (the chip) first: the fallback while the voices route is missing. */
export const FALLBACK_VOICES: LeadOption[] = [{ id: 'pipip', name: 'pipip · chip', engine: 'pipip' }, ...voiceCatalog().map((v) => ({ id: v.id, name: voiceName(v), engine: ENGINE_LABEL[v.engine] }))];

async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}
const unwrap = (x: unknown, key: string): unknown => (x && typeof x === 'object' && !Array.isArray(x) && key in x ? (x as Record<string, unknown>)[key] : x);

export function useStreamSound(pollMs = 4000) {
  const [sound, setSound] = useState<StreamSound>(defaultSound);
  const [connected, setConnected] = useState<boolean | null>(null);
  const pending = useRef<{ patch: Record<string, unknown>; timer: ReturnType<typeof setTimeout> | null }>({ patch: {}, timer: null });
  const load = useCallback(async () => {
    try { const x = await getJson(BASE); if (!pending.current.timer) setSound(readSound(unwrap(x, 'sound'))); setConnected(true); }
    catch { setConnected(false); }
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), pollMs); return () => clearInterval(t); }, [load, pollMs]);

  /** Shown at once; sent 200 ms after the last move. Nested objects merge (layers.arps.on, engines.vovov.level). */
  const change = useCallback((patch: SoundPatch) => {
    setSound((s) => mergeSound(s, patch));
    const p = pending.current;
    p.patch = deepMerge(p.patch, patch as Record<string, unknown>);
    if (p.timer) clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      const body = p.patch; p.patch = {}; p.timer = null;
      fetch(BASE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        .then(async (r) => { if (!r.ok) throw new Error(`${r.status}`); const x = await r.json().catch(() => null); if (x && !pending.current.timer) setSound(readSound(unwrap(x, 'sound'))); setConnected(true); })
        .catch(() => setConnected(false));
    }, 200);
  }, []);

  /** Replace the whole mix (Load a liked one). */
  const replace = useCallback(async (s: StreamSound): Promise<boolean> => {
    setSound(s);
    try { const r = await fetch(BASE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(s) }); setConnected(r.ok); return r.ok; } catch { setConnected(false); return false; }
  }, []);
  return { sound, connected, change, replace, reload: load };
}

function deepMerge(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const o: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const cur = o[k];
    o[k] = v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur) ? deepMerge(cur as Record<string, unknown>, v as Record<string, unknown>) : v;
  }
  return o;
}

/** The lead voices the stream may use: the server's list, else leadPick's own. */
export function useLeadVoices(): LeadOption[] {
  const [v, setV] = useState<LeadOption[]>(FALLBACK_VOICES);
  useEffect(() => {
    getJson(`${BASE}/voices`).then((x) => {
      const list = unwrap(x, 'voices');
      if (Array.isArray(list)) {
        const ok = list.filter((e): e is LeadOption => !!e && typeof e.id === 'string').map((e) => ({ id: e.id, name: typeof e.name === 'string' ? e.name : e.id, engine: typeof e.engine === 'string' ? e.engine : '' }));
        if (ok.length) setV(ok);
      }
    }).catch(() => { /* the route isn't there yet: leadPick's list */ });
  }, []);
  return v;
}

/** The engines' levels on the stream, a few times a second; null when the route is missing (no meters then). */
export function useEngineMeters(ms = 250): Meters | null {
  const [m, setM] = useState<Meters | null>(null);
  useEffect(() => {
    let live = true, missing = 0, t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try { const x = unwrap(await getJson(`${BASE}/meters`), 'meters'); if (live) setM(x && typeof x === 'object' ? (x as Meters) : null); missing = 0; }
      catch { missing++; if (live) setM(null); }
      if (live) t = setTimeout(tick, missing ? Math.min(30_000, ms * 20 * missing) : ms); // a missing route is asked about rarely
    };
    void tick();
    return () => { live = false; clearTimeout(t); };
  }, [ms]);
  return m;
}

/** The liked mixes, newest first; null while the route is missing. */
export function useSoundLikes() {
  const [likes, setLikes] = useState<SoundLike[] | null>(null);
  const load = useCallback(async () => {
    try { const x = unwrap(await getJson(`${BASE}/likes`), 'likes'); setLikes(Array.isArray(x) ? x.map(readLike).filter((l): l is SoundLike => !!l).sort((a, b) => b.at.localeCompare(a.at)) : []); }
    catch { setLikes(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  /** "Sounds good": what the server remembered, or null when it could not. */
  const like = useCallback(async (note: string): Promise<SoundLike | null> => {
    try {
      const r = await fetch(`${BASE}/like`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(note.trim() ? { note: note.trim() } : {}) });
      if (!r.ok) return null;
      const l = readLike(unwrap(await r.json().catch(() => null), 'like'));
      void load();
      return l;
    } catch { return null; }
  }, [load]);
  const remove = useCallback(async (id: string) => {
    try { await fetch(`${BASE}/likes/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch { /* shown as it was */ }
    void load();
  }, [load]);
  return { likes, like, remove, reload: load };
}
