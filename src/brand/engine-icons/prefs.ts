// The engine icon preference: which treatment (A foil sticker, B glass prism, C projected hologram, D wireframe light;
// C by default) and the hover effect (the 3D tilt and holo foil): on or off, and how strong. Saved per machine.
import { useSyncExternalStore } from 'react';
import { DEFAULT_TREATMENT, isTreatment, type TreatmentId } from './index';

export interface EngineIconPrefs {
  treatment: TreatmentId;
  /** The tilt and holo foil on hover. */
  hover: boolean;
  /** 0.2..1: how far tiles lean and how strong the foil is. */
  intensity: number;
}

export const ICON_PREFS_KEY = 'ozo.engine-icons';
export const DEFAULT_ICON_PREFS: EngineIconPrefs = { treatment: DEFAULT_TREATMENT, hover: true, intensity: 0.8 };

const subs = new Set<() => void>();
let cur: EngineIconPrefs | null = null;

/** Parse whatever was saved, falling back field by field. */
export function parseIconPrefs(raw: string | null | undefined): EngineIconPrefs {
  try {
    const v = raw ? JSON.parse(raw) : {};
    const intensity = Number(v?.intensity);
    return {
      treatment: isTreatment(v?.treatment) ? v.treatment : DEFAULT_ICON_PREFS.treatment,
      hover: typeof v?.hover === 'boolean' ? v.hover : DEFAULT_ICON_PREFS.hover,
      intensity: Number.isFinite(intensity) ? Math.min(1, Math.max(0.2, intensity)) : DEFAULT_ICON_PREFS.intensity,
    };
  } catch {
    return { ...DEFAULT_ICON_PREFS };
  }
}

export function iconPrefs(): EngineIconPrefs {
  if (!cur) {
    let raw: string | null = null;
    try { raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(ICON_PREFS_KEY); } catch { /* storage off */ }
    cur = parseIconPrefs(raw);
  }
  return cur;
}

export function setIconPrefs(patch: Partial<EngineIconPrefs>) {
  cur = parseIconPrefs(JSON.stringify({ ...iconPrefs(), ...patch }));
  try { localStorage.setItem(ICON_PREFS_KEY, JSON.stringify(cur)); } catch { /* storage off: applies to this page */ }
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  subs.add(f);
  const onStorage = (e: StorageEvent) => { if (e.key === ICON_PREFS_KEY) { cur = null; f(); } };
  if (typeof addEventListener !== 'undefined') addEventListener('storage', onStorage);
  return () => { subs.delete(f); if (typeof removeEventListener !== 'undefined') removeEventListener('storage', onStorage); };
};

export const useIconPrefs = (): EngineIconPrefs => useSyncExternalStore(subscribe, iconPrefs, () => DEFAULT_ICON_PREFS);
