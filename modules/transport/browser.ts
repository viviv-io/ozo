// The transport in the browser: the one Transport on globalThis, fed by every AudioContext and media element the page
// makes, plus named sources (the radio) and Panic hooks (engines, the jam keyboard).
//
// How every source obeys it without each one being rewritten: `installTransport()` wraps the AudioContext constructor so
// every context's `destination` is a gain (the gate) in front of the real one, and wraps HTMLMediaElement.play so every
// element is known. It must run before anything makes a context (src/main.ts imports it first).
//
// Local only: this silences what plays in this tab (speakers and the chosen output device). Anything sent out as a
// stream (a MediaStreamDestination: the broadcast station mix, capture) is a separate path and keeps its own controls.
import { Transport, type GatedContext, type SoundMeta } from './core';

export type { TransportSnapshot, TransportMode } from './core';

const G = globalThis as unknown as { __ozoTransport?: Transport; __ozoTransportInstalled?: boolean };

export function transport(): Transport { return (G.__ozoTransport ??= new Transport()); }

type ACtor = typeof AudioContext;

// ---------- remembered between visits ----------
const PREFS_KEY = 'ozo.transport.v1';
export interface TransportPrefs { volume: number; muted: boolean; headroom: 'low' | 'balanced' | 'safe' }
export function loadPrefs(): TransportPrefs {
  const d: TransportPrefs = { volume: 1, muted: false, headroom: 'balanced' };
  try {
    const o = JSON.parse(globalThis.localStorage?.getItem(PREFS_KEY) ?? '{}') as Partial<TransportPrefs>;
    return { volume: typeof o.volume === 'number' ? Math.max(0, Math.min(1, o.volume)) : d.volume, muted: o.muted === true, headroom: o.headroom === 'low' || o.headroom === 'safe' ? o.headroom : 'balanced' };
  } catch { return d; }
}
export function savePrefs(p: Partial<TransportPrefs>): TransportPrefs {
  const next = { ...loadPrefs(), ...p };
  try { globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  return next;
}

// ---------- who made a sound ----------
/** Guess a context's name, kind and place from the call stack that made it (module paths) and the current page. */
export function describeFrom(stack: string, hash: string): SoundMeta {
  const route = hash.replace(/^#/, '').split('?')[0] || '/';
  const frames = stack.split('\n').slice(1);
  let dir = '', sub = '', file = '';
  for (const f of frames) {
    const m = /\/(?:modules|src)\/([\w.-]+)(?:\/([\w.-]+))?(?:\/([\w.-]+))?/.exec(f);
    if (!m || m[1] === 'transport' || m[1] === 'bus') continue;
    dir = m[1]!; sub = m[2] ?? ''; file = m[3] ?? ''; break;
  }
  const tidy = (x: string) => x.replace(/\.(t|j)sx?.*$/, '');
  const name = tidy(file || sub || dir) || 'audio';
  const demo = /demo/i.test(`${sub}${file}`);
  let kind = 'audio', pop: string | undefined;
  if (demo) kind = 'demo loop';
  else if (/^(radio|ozo-fm)$/.test(dir)) kind = 'radio station';
  else if (/^(synths|instruments|keys|kekek|generate|create)$/.test(dir)) kind = 'engine';
  else if (/^(pops|mess|lopol|capture|fx|dock|cheatsheets)$/.test(dir)) { kind = 'pop'; pop = dir === 'mess' ? 'punup' : dir; }
  else if (dir === 'daw') kind = 'scene';
  else if (/playground|patch/.test(dir + sub)) kind = 'node';
  else if (dir === 'folof' || route.startsWith('/folof')) kind = 'folof feed';
  else if (dir === 'pages' && /playground/i.test(sub)) kind = 'node';
  return { name: dir && name !== dir ? `${name}` : name, kind, where: route, route, ...(pop ? { pop } : {}) };
}

function gated(ctx: AudioContext, tr: Transport, stack: string): void {
  const real = ctx.destination;
  const gate = ctx.createGain();
  const master = ctx.createGain(); // master volume, mute and solo (core.ts applyLevels), after the gate the fades use
  const meter = ctx.createAnalyser(); meter.fftSize = 512;
  gate.connect(master).connect(real); gate.connect(meter);
  const buf = new Float32Array(meter.fftSize);
  Object.defineProperty(ctx, 'destination', { value: gate, configurable: true });
  const g: GatedContext = {
    raw: ctx,
    get state() { return ctx.state; },
    get currentTime() { return ctx.currentTime; },
    gate, master,
    meta: describeFrom(stack, globalThis.location?.hash ?? ''),
    level() {
      if (ctx.state !== 'running') return 0;
      meter.getFloatTimeDomainData(buf);
      let ss = 0; for (let i = 0; i < buf.length; i++) ss += buf[i]! * buf[i]!;
      return Math.sqrt(ss / buf.length);
    },
    suspend: () => ctx.suspend(),
    resume: () => ctx.resume(),
  };
  const forget = tr.addContext(g);
  ctx.addEventListener('statechange', () => { if (ctx.state === 'running') tr.adopt(); else if (ctx.state === 'closed') forget(); });
  const make = ctx.createMediaElementSource.bind(ctx);
  ctx.createMediaElementSource = (el: HTMLMediaElement) => { tr.routedMedia(el); return make(el); };
}

/** Wrap the page's AudioContext and media elements. Idempotent (HMR-safe). */
export function installTransport(): Transport {
  const tr = transport();
  if (!G.__ozoTransportInstalled) { const p = loadPrefs(); tr.setVolume(p.volume); tr.setMuted(p.muted); tr.subscribe(() => { const g = tr.get(); const q = loadPrefs(); if (q.volume !== g.volume || q.muted !== g.muted) savePrefs({ volume: g.volume, muted: g.muted }); }); }
  if (G.__ozoTransportInstalled || typeof AudioContext === 'undefined') return tr;
  G.__ozoTransportInstalled = true;
  const wrap = (Native: ACtor): ACtor => new Proxy(Native, {
    construct(target, args, newTarget) {
      const ctx = Reflect.construct(target, args, newTarget) as AudioContext;
      try { gated(ctx, tr, new Error().stack ?? ''); } catch (e) { console.warn('transport: a context was left ungated', e); }
      return ctx;
    },
  });
  const w = globalThis as unknown as { AudioContext: ACtor; webkitAudioContext?: ACtor };
  w.AudioContext = wrap(w.AudioContext);
  if (w.webkitAudioContext) w.webkitAudioContext = wrap(w.webkitAudioContext);
  if (typeof HTMLMediaElement !== 'undefined') {
    const proto = HTMLMediaElement.prototype, play = proto.play;
    proto.play = function (this: HTMLMediaElement) {
      if (!(this as { meta?: SoundMeta }).meta) (this as { meta?: SoundMeta }).meta = { ...describeFrom(new Error().stack ?? '', globalThis.location?.hash ?? ''), name: decodeURIComponent((this.currentSrc || this.src || 'media').split('/').pop()?.split('?')[0] ?? 'media') };
      tr.addMedia(this);
      tr.adopt();
      return play.call(this);
    };
  }
  return tr;
}

/** Poll the levels while anything listens (about 6 a second; paused while the tab is hidden). */
export function watchTransport(): () => void {
  const tr = transport();
  const id = setInterval(() => { if (!document.hidden) tr.refresh(); }, 160);
  tr.refresh();
  return () => clearInterval(id);
}
