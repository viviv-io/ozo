// A small host/guest link between windows (BroadcastChannel by default), for any app that keeps one copy of its state
// in one window and shows it in others. No React, no ozo imports: senes uses it today, and a stand-alone senes (its
// own product that ozo opens in a new window) can take it as it is.
//
// - One window is the **host**: it owns the state, runs commands and publishes snapshots. Every other is a **guest**:
//   it applies snapshots and sends commands.
// - Joining: a window says hello and waits `wait` ms. If a host answers it is a guest, else it becomes the host.
// - Leaving: the host hands over (its last state goes to one guest, which becomes host), so closing either window never
//   stops the other. A guest just says bye.
// - Two hosts at once (a race) settle on the lower id; the other turns guest.

/** The message port: a BroadcastChannel, or anything shaped like one (tests use an in-memory hub). */
export interface LinkPort {
  postMessage(m: unknown): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  close(): void;
}

export type LinkRole = 'joining' | 'host' | 'guest';

type Msg<S, C> =
  | { k: 'hello'; from: string }
  | { k: 'host'; from: string; state: S }
  | { k: 'state'; from: string; state: S }
  | { k: 'cmd'; from: string; cmd: C }
  | { k: 'bye'; from: string; next: string | null; state: S | null };

export interface LinkOptions<S, C> {
  /** Channel name; every window of one app uses the same. */
  name: string;
  /** This window's id (defaults to a random one). Lower ids win a host race. */
  id?: string;
  /** Make the port (default: new BroadcastChannel(name)). */
  port?: (name: string) => LinkPort;
  /** How long to wait for a host after hello, ms. Default 250. */
  wait?: number;
  /** Host side: the state to publish. */
  snapshot: () => S;
  /** Guest side: a snapshot arrived. Also called on the guest that takes over, with the handed-over state. */
  apply: (state: S) => void;
  /** Host side: a guest's command. */
  run: (cmd: C) => void;
  /** Host side: called when this window becomes host by a handover, with the last state (null when there was none). */
  promoted?: (state: S | null) => void;
  /** Timers (tests). */
  setTimeout?: (fn: () => void, ms: number) => unknown;
}

export interface Link<C> {
  readonly id: string;
  readonly role: LinkRole;
  /** Guests seen (ids), host included when this is a guest. */
  readonly peers: readonly string[];
  /** Host: publish the state now. Guest: nothing. */
  publish(): void;
  /** Run a command: on the host directly, on a guest it goes to the host. */
  command(cmd: C): void;
  onRole(fn: (role: LinkRole) => void): () => void;
  /** Leave: a host hands over to a guest (if any), a guest says bye. */
  close(): void;
}

let n = 0;
const rid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${n++}`;

export function openLink<S, C>(o: LinkOptions<S, C>): Link<C> {
  const id = o.id ?? rid();
  const port = (o.port ?? ((name: string) => new BroadcastChannel(name) as unknown as LinkPort))(o.name);
  const later = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const peers = new Set<string>();
  const roleFns = new Set<(r: LinkRole) => void>();
  let role: LinkRole = 'joining';
  let host: string | null = null;
  let closed = false;
  const send = (m: Msg<S, C>) => { if (!closed) port.postMessage(m); };
  const setRole = (r: LinkRole) => { if (r === role) return; role = r; for (const f of roleFns) f(r); };
  const becomeHost = (state: S | null, handed: boolean) => {
    host = id;
    setRole('host');
    if (handed) o.promoted?.(state);
    send({ k: 'state', from: id, state: o.snapshot() });
  };

  port.onmessage = (e) => {
    const m = e.data as Msg<S, C>;
    if (!m || typeof m !== 'object' || m.from === id) return;
    switch (m.k) {
      case 'hello':
        peers.add(m.from);
        if (role === 'host') send({ k: 'host', from: id, state: o.snapshot() });
        break;
      case 'host':
      case 'state':
        peers.add(m.from);
        if (role === 'host') {
          // two hosts: the lower id keeps it
          if (m.from < id) { host = m.from; setRole('guest'); o.apply(m.state); }
          else send({ k: 'host', from: id, state: o.snapshot() });
          break;
        }
        host = m.from;
        if (role === 'joining') setRole('guest');
        o.apply(m.state);
        break;
      case 'cmd':
        peers.add(m.from);
        if (role === 'host') { o.run(m.cmd); send({ k: 'state', from: id, state: o.snapshot() }); }
        break;
      case 'bye':
        peers.delete(m.from);
        if (m.from === host) {
          host = null;
          if (m.next === id) { if (m.state) o.apply(m.state); becomeHost(m.state, true); }
          else if (!m.next) send({ k: 'hello', from: id });
        }
        break;
    }
  };
  send({ k: 'hello', from: id });
  later(() => { if (role === 'joining' && !closed) becomeHost(null, false); }, o.wait ?? 250);

  return {
    id,
    get role() { return role; },
    get peers() { return [...peers]; },
    publish() { if (role === 'host') send({ k: 'state', from: id, state: o.snapshot() }); },
    command(cmd) {
      if (role === 'host' || role === 'joining') { o.run(cmd); if (role === 'host') send({ k: 'state', from: id, state: o.snapshot() }); }
      else send({ k: 'cmd', from: id, cmd });
    },
    onRole(fn) { roleFns.add(fn); return () => roleFns.delete(fn); },
    close() {
      if (closed) return;
      const next = role === 'host' ? [...peers].sort()[0] ?? null : null;
      send({ k: 'bye', from: id, next, state: role === 'host' ? o.snapshot() : null });
      closed = true;
      port.onmessage = null;
      port.close();
    },
  };
}

/** An in-memory stand-in for BroadcastChannel: every port on one hub hears every other (not itself), asynchronously
 *  like the real thing (`flush()` delivers what is queued). For tests and for one-window use. */
export function memoryHub() {
  const ports = new Set<LinkPort>();
  const queue: (() => void)[] = [];
  return {
    port: (): LinkPort => {
      const p: LinkPort = {
        onmessage: null,
        postMessage: (m) => { const data = structuredClone(m); for (const q of ports) if (q !== p) queue.push(() => q.onmessage?.({ data })); },
        close: () => { ports.delete(p); },
      };
      ports.add(p);
      return p;
    },
    /** Deliver every queued message (and any they cause). */
    flush: () => { for (let i = 0; i < 1000 && queue.length; i++) queue.shift()!(); },
  };
}
