// ozo's flavours, one codebase: full, offline (never touches the internet; local models allowed) and no-agent (no AI
// at all, scripts only, and offline too). The server runs in one mode (`--mode <m>` or OZO_MODE) and serves the build
// made for it (dist/<mode>). The ceiling is enforced here, not only hidden in the page:
//  - tools above the mode's runs_on ceiling are left out of every list and refused by the runner and the palette;
//  - fetch is guarded: no non-loopback request in offline or no-agent, and nothing to Ollama in no-agent;
//  - child processes (the project's tools) get proxy settings that send any outbound HTTP to a closed local port.

import { fits, type Tier } from '../runs-on';
import FEATURES from './features.json';

export const FLAVOURS = ['full', 'offline', 'no-agent'] as const;
export type Flavour = (typeof FLAVOURS)[number];

function pick(): Flavour {
  const i = process.argv.indexOf('--mode');
  const v = (i >= 0 ? process.argv[i + 1] : process.argv.find((a) => a.startsWith('--mode='))?.slice(7)) ?? process.env.OZO_MODE ?? 'full';
  if (!(FLAVOURS as readonly string[]).includes(v)) { console.error(`unknown mode "${v}": use ${FLAVOURS.join(', ')}`); process.exit(2); }
  return v as Flavour;
}

export const MODE: Flavour = pick();
/** The most a tool may need in this mode. */
export const CEILING: Tier = MODE === 'full' ? 'paid' : MODE === 'offline' ? 'local' : 'script';
/** The internet is allowed (full only). */
export const NET = MODE === 'full';
/** Any AI, local or remote (not in no-agent). */
export const AI = MODE !== 'no-agent';
/** The dev build (`bun run dev` passes --dev): dev-only features such as Progress. Never set for a built flavour. */
export const DEV = process.argv.includes('--dev') || process.env.OZO_DEV === '1';
/** A broadcast station (`bun run station` passes --station): the dev build's Broadcast view and its routes, served
 *  from dist/station. Never set for a public flavour. */
export const STATION = process.argv.includes('--station') || process.env.OZO_STATION === '1';

export const allows = (t: Tier | undefined) => fits(t ?? 'script', CEILING);

export interface Feature { id: string; title: string; runsOn: Tier; net?: boolean; route?: string; dev?: boolean }
/** The feature manifest: each feature's tier and whether it needs the internet. */
export const features = FEATURES as Feature[];
export const inMode = (f: Feature) => allows(f.runsOn) && (NET || !f.net) && (DEV || !f.dev);
export const leftOut = () => features.filter((f) => !inMode(f));

const LOOP = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i;
export const loopback = (host: string) => LOOP.test(host);

/** Installs the outbound guard on fetch (once). */
export function guardFetch(ollama: string) {
  const g = globalThis as unknown as { __ozoGuard?: boolean };
  if (g.__ozoGuard || MODE === 'full') return;
  g.__ozoGuard = true;
  const real = globalThis.fetch;
  const oll = (() => { try { return new URL(ollama); } catch { return null; } })();
  const guarded = (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (!loopback(u.hostname)) return Promise.reject(new Error(`${MODE} mode: no requests outside this machine (${u.host})`));
    if (!AI && (u.port === '11434' || (oll && u.host === oll.host))) return Promise.reject(new Error('no-agent mode: no AI'));
    return real(input, init);
  };
  globalThis.fetch = Object.assign(guarded, real) as typeof fetch;
}

/** Environment for the project's tools: in offline and no-agent, outbound HTTP goes to a closed local port. */
export function childEnv(): Record<string, string> {
  if (MODE === 'full') return { OZO_MODE: MODE };
  const dead = 'http://127.0.0.1:9';
  // no-agent proxies localhost too, so a tool's call to Ollama fails fast and it falls back to measured tags.
  const direct = AI ? 'localhost,127.0.0.1,::1' : '';
  return { OZO_MODE: MODE, OZO_OFFLINE: '1', ...(AI ? {} : { OZO_NO_AI: '1', OLLAMA_HOST: '127.0.0.1:9' }),
    HTTP_PROXY: dead, HTTPS_PROXY: dead, ALL_PROXY: dead, http_proxy: dead, https_proxy: dead, all_proxy: dead, NO_PROXY: direct, no_proxy: direct };
}
