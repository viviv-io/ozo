// The transport in the browser: the one Transport on globalThis, fed by every AudioContext and media element the page
// makes, plus named sources (the radio) and Panic hooks (engines, the jam keyboard).
//
// How every source obeys it without each one being rewritten: `installTransport()` wraps the AudioContext constructor so
// every context's `destination` is a gain (the gate) in front of the real one, and wraps HTMLMediaElement.play so every
// element is known. It must run before anything makes a context (src/main.ts imports it first).
//
// Local only: this silences what plays in this tab (speakers and the chosen output device). Anything sent out as a
// stream (a MediaStreamDestination: the broadcast station mix, capture) is a separate path and keeps its own controls.
import { Transport, type GatedContext } from './core';

export type { TransportSnapshot, TransportMode } from './core';

const G = globalThis as unknown as { __ozoTransport?: Transport; __ozoTransportInstalled?: boolean };

export function transport(): Transport { return (G.__ozoTransport ??= new Transport()); }

type ACtor = typeof AudioContext;

function gated(ctx: AudioContext, tr: Transport): void {
  const real = ctx.destination;
  const gate = ctx.createGain();
  const meter = ctx.createAnalyser(); meter.fftSize = 512;
  gate.connect(real); gate.connect(meter);
  const buf = new Float32Array(meter.fftSize);
  Object.defineProperty(ctx, 'destination', { value: gate, configurable: true });
  const g: GatedContext = {
    raw: ctx,
    get state() { return ctx.state; },
    get currentTime() { return ctx.currentTime; },
    gate,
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
  if (G.__ozoTransportInstalled || typeof AudioContext === 'undefined') return tr;
  G.__ozoTransportInstalled = true;
  const wrap = (Native: ACtor): ACtor => new Proxy(Native, {
    construct(target, args, newTarget) {
      const ctx = Reflect.construct(target, args, newTarget) as AudioContext;
      try { gated(ctx, tr); } catch (e) { console.warn('transport: a context was left ungated', e); }
      return ctx;
    },
  });
  const w = globalThis as unknown as { AudioContext: ACtor; webkitAudioContext?: ACtor };
  w.AudioContext = wrap(w.AudioContext);
  if (w.webkitAudioContext) w.webkitAudioContext = wrap(w.webkitAudioContext);
  if (typeof HTMLMediaElement !== 'undefined') {
    const proto = HTMLMediaElement.prototype, play = proto.play;
    proto.play = function (this: HTMLMediaElement) {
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
