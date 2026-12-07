// What this device can run, decided once at start, so an older phone gets a lighter ozo fm instead of a blank page.
// public/boot.js runs first (plain ES5, so even a browser too old for the page runs it): it shows the "needs a newer
// browser" page when the page's own script never starts (too old to parse it) or fails at once. This file picks the
// tier for a browser that did start:
//   full  AudioWorklet, WebGL2, 4 or more cores and 3 GB or more (where the browser says): everything.
//   lite  AudioWorklet, but no WebGL2, few cores or little memory: fewer engines (no vovov, no tumut breaks layer, no
//         atmosphere return), a smaller and slower picture (a still one without WebGL2). Also where a full device
//         strains: audio running late or frames climbing past ~45 ms step it down to lite while it plays (adaptive).
//   none  no Web Audio or no AudioWorklet (Safari 14.0 to 14.4, very old Chromium): the friendly page instead.
// WebAssembly SIMD and threads, SharedArrayBuffer, cross-origin isolation and OffscreenCanvas are detected and shown in
// the performance overlay, but nothing in ozo fm needs them (Holo's WebAssembly has a JS fallback), so they do not
// lower the tier.
export type Tier = 'full' | 'lite' | 'none';

export interface Caps {
  audio: boolean; worklet: boolean; webgl2: boolean; webgl1: boolean; offscreen: boolean;
  wasm: boolean; wasmSimd: boolean; sab: boolean; isolated: boolean;
  cores: number | null; memory: number | null;
}

/** Why a tier was picked, in words (for the overlay and the fallback page). */
export interface TierPick { tier: Tier; why: string[] }

/** The tier for a set of capabilities. Pure (tests feed it old devices). `force` comes from ?tier= (testing). */
export function pickTier(c: Caps, force?: string | null): TierPick {
  if (!c.audio) return { tier: 'none', why: ['no Web Audio'] };
  if (!c.worklet) return { tier: 'none', why: ['no AudioWorklet (Safari 14.5 or newer, Chrome 66 or newer)'] };
  if (force === 'lite' || force === 'full') return { tier: force, why: [`forced ${force}`] };
  const why: string[] = [];
  if (!c.webgl2) why.push(c.webgl1 ? 'WebGL 1 only: a still picture' : 'no WebGL: a still picture');
  if (c.cores !== null && c.cores < 4) why.push(`${c.cores} cores`);
  if (c.memory !== null && c.memory < 3) why.push(`${c.memory} GB memory`);
  return why.length ? { tier: 'lite', why } : { tier: 'full', why: [] };
}

// The smallest module with one SIMD instruction (v128.const, i32x4.splat), as wasm-feature-detect checks it.
const SIMD = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11];

/** The browser's capabilities (no side effects beyond a throwaway canvas). */
export function detect(): Caps {
  const w = globalThis as unknown as Record<string, unknown> & { navigator?: Navigator & { deviceMemory?: number } };
  const AC = (w.AudioContext ?? w.webkitAudioContext) as { prototype?: object } | undefined;
  const gl = (kind: 'webgl2' | 'webgl') => { try { return !!document.createElement('canvas').getContext(kind); } catch { return false; } };
  const wasm = typeof WebAssembly === 'object' && typeof WebAssembly.validate === 'function';
  let wasmSimd = false;
  try { wasmSimd = wasm && WebAssembly.validate(new Uint8Array(SIMD)); } catch { /* none */ }
  const nav = w.navigator;
  return {
    audio: !!AC,
    worklet: typeof w.AudioWorkletNode === 'function' && !!AC && 'audioWorklet' in (AC.prototype ?? {}),
    webgl2: gl('webgl2'), webgl1: gl('webgl'),
    offscreen: typeof w.OffscreenCanvas === 'function',
    wasm, wasmSimd,
    sab: typeof w.SharedArrayBuffer === 'function', isolated: w.crossOriginIsolated === true,
    cores: typeof nav?.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    memory: typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : null,
  };
}

/** The capabilities in a few words, for the performance overlay. */
export const capsWords = (c: Caps): string =>
  [c.webgl2 ? 'WebGL2' : c.webgl1 ? 'WebGL1' : 'no WebGL', c.wasmSimd ? 'WASM SIMD' : c.wasm ? 'WASM' : 'no WASM', c.sab && c.isolated ? 'SAB' : 'no SAB',
    c.offscreen ? 'OffscreenCanvas' : 'no OffscreenCanvas', c.cores !== null ? `${c.cores} cores` : '', c.memory !== null ? `${c.memory} GB` : ''].filter(Boolean).join(' · ');

/**
 * Strain watch for adaptive quality: a sample is "bad" when audio ran late or a frame took too long. Several bad
 * samples within a window step down once (the caller turns lite on); good ones never step back up while playing, so
 * the sound does not flip back and forth.
 */
export class Strain {
  private bad: number[] = [];
  stepped = false;
  constructor(private limit = 4, private windowMs = 8000) {}
  /** Record a bad sample at `now` (ms); true once, when it is time to step down. */
  hit(now: number): boolean {
    if (this.stepped) return false;
    this.bad = [...this.bad.filter((t) => now - t < this.windowMs), now];
    if (this.bad.length >= this.limit) { this.stepped = true; return true; }
    return false;
  }
}
