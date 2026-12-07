// Live link, the server half: a UDP listener on 127.0.0.1 that hears the ozo Link Max for Live device (Live's tempo,
// play state, beat, scene and clip names, the track's level) and sends notes back to it. Loopback only, so it is
// allowed in every flavour. The page reads it through routes.ts (a snapshot and an event stream).
import { ACK, DEFAULT_PORT, EMPTY, PANIC, isLoopback, noteMessage, parseLive, type LiveState } from './protocol';

export interface LinkSnapshot { listening: boolean; port: number; linked: boolean; at: number; state: LiveState; error?: string }
type Listener = (s: LinkSnapshot) => void;

interface Link {
  sock: { send(data: string, port: number, address: string): boolean; close(): void } | null;
  port: number; error?: string;
  state: LiveState; at: number;
  peer: { port: number; address: string } | null;
  listeners: Set<Listener>;
  timer: ReturnType<typeof setInterval> | null;
  offTimers: Set<ReturnType<typeof setTimeout>>;
}

/** Heard within this long: linked. */
export const LINK_TIMEOUT_MS = 3000;

let link: Link | null = null;

export function snapshot(now = Date.now()): LinkSnapshot {
  if (!link) return { listening: false, port: 0, linked: false, at: 0, state: EMPTY };
  return { listening: Boolean(link.sock), port: link.port, linked: Boolean(link.sock) && now - link.at < LINK_TIMEOUT_MS, at: link.at, state: link.state, ...(link.error ? { error: link.error } : {}) };
}

export function subscribe(f: Listener): () => void {
  link?.listeners.add(f);
  return () => { link?.listeners.delete(f); };
}

/** Starts listening (once). A port already taken leaves the link off with the reason, and ozo runs on. */
export async function start(port = DEFAULT_PORT): Promise<LinkSnapshot> {
  if (link) return snapshot();
  const l: Link = { sock: null, port, state: { ...EMPTY }, at: 0, peer: null, listeners: new Set(), timer: null, offTimers: new Set() };
  link = l;
  try {
    l.sock = await Bun.udpSocket({
      hostname: '127.0.0.1', port,
      socket: {
        data(_s, buf, rport, addr) {
          if (!isLoopback(addr)) return;
          const st = parseLive(buf);
          if (!st) return;
          const fresh = Date.now() - l.at >= LINK_TIMEOUT_MS;
          l.state = st; l.at = Date.now(); l.peer = { port: rport, address: addr };
          if (fresh) send(ACK);
          const snap = snapshot();
          for (const f of l.listeners) { try { f(snap); } catch { /* a closed stream */ } }
        },
      },
    });
    l.port = (l.sock as unknown as { port: number }).port ?? port;
    l.timer = setInterval(() => { if (snapshot().linked) send(ACK); }, 1000);
  } catch (e) {
    l.error = `Live link off: port ${port} is in use or not allowed (${e instanceof Error ? e.message : e})`;
    console.warn(l.error);
  }
  return snapshot();
}

export function stop() {
  if (!link) return;
  if (link.timer) clearInterval(link.timer);
  for (const t of link.offTimers) clearTimeout(t);
  link.sock?.close();
  link = null;
}

function send(msg: string): boolean {
  if (!link?.sock || !link.peer) return false;
  try { return link.sock.send(msg, link.peer.port, link.peer.address); } catch { return false; }
}

/** Plays notes on the device's track: each note on now, and off after its length (ms). Returns how many went out. */
export function playNotes(notes: { pitch: number; velocity?: number; ms?: number }[]): number {
  if (!link?.sock || !snapshot().linked) return 0;
  let sent = 0;
  for (const nt of notes.slice(0, 32)) {
    const on = noteMessage(nt.pitch, nt.velocity ?? 100);
    if (!on || !send(on)) continue;
    sent++;
    const ms = Math.min(16000, Math.max(20, nt.ms ?? 500));
    const t = setTimeout(() => { link?.offTimers.delete(t); const off = noteMessage(nt.pitch, 0); if (off) send(off); }, ms);
    link.offTimers.add(t);
  }
  return sent;
}

export function panic(): boolean {
  if (link) { for (const t of link.offTimers) clearTimeout(t); link.offTimers.clear(); }
  return send(PANIC);
}
