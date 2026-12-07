// Phone links: the same page on this Mac's tailnet name (https, through `tailscale serve`, tailnet only), so every
// dashboard can show a link and QR for the phone (maia-ui ShareLink). The name comes from the dev server's
// /api/tailnet (read at runtime there, never written in the repo), or from the address bar when the page is already
// open over the tailnet. Built flavours have no /api/tailnet and show no phone links.
import { useEffect, useState } from 'react';
import { get } from '../api';

const LOOP = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i;
let asked: Promise<string | null> | null = null;

/** True when this page itself was opened over the tailnet (on the phone, loopback links lead nowhere). */
export const onTailnet = () => typeof location !== 'undefined' && location.hostname.endsWith('.ts.net');

export function tailnetHost(): Promise<string | null> {
  if (onTailnet()) return Promise.resolve(location.hostname);
  if (!__OZO_DEV__) return Promise.resolve(null);
  return (asked ??= get<{ host: string | null }>('/api/tailnet').then((r) => r.host ?? null).catch(() => null));
}

/** A loopback http link (http://127.0.0.1:5847/x) as its tailnet https link, or null when it is not one or there is no name. */
export function phoneUrl(url: string | undefined, host: string | null, base = typeof location !== 'undefined' ? location.href : 'http://127.0.0.1/'): string | null {
  if (!url || !host) return null;
  try {
    const u = new URL(url, base);
    if (u.protocol !== 'http:' || !LOOP.test(u.hostname) || !u.port) return null;
    return `https://${host}:${u.port}${u.pathname}${u.search}${u.hash}`;
  } catch { return null; }
}

/** This Mac's tailnet name, once known (null while asking or when Tailscale is off). */
export function useTailnet(): string | null {
  const [host, setHost] = useState<string | null>(onTailnet() ? location.hostname : null);
  useEffect(() => { let live = true; void tailnetHost().then((h) => { if (live) setHost(h); }); return () => { live = false; }; }, []);
  return host;
}

/** Where an Open link should go: on the phone, the tailnet link (loopback is the phone itself); here, the link as given. */
export const openHref = (url: string | undefined, host: string | null) => (onTailnet() ? phoneUrl(url, host) ?? url : url);
