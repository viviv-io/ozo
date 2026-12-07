// The page side of beleb (the dynamic EQ): an insert ({ input, output }) wrapping the 'beleb-eq' worklet, with a
// mirror of the state so save() is instant, a key input for the external sidechain, and pre/post analysers for the
// spectrum. Works before the worklet has loaded: input passes straight to output until then, and every call made
// meanwhile is replayed on load.
//
//   const eq = createBelebNode(ctx, { state: MASTER_PRESETS.polish });
//   src.connect(eq.input); eq.output.connect(dest);
//   eq.setBand({ ...eq.save().bands[0], gain: -3 });
//   eq.setKey(kickBus);                 // bands set to source 'external' now listen to the kick
import { type Band, type BelebState, EMPTY_STATE, type PhaseMode, parseState } from './design';
import { LIN_LATENCY } from './linear';
import type { BelebMessage, BelebMeterReply } from './protocol';
import workletUrl from './worklet.ts?worker&url';

export interface BelebNode {
  readonly input: GainNode;
  readonly output: GainNode;
  /** Where an external sidechain plugs in (setKey connects to it). */
  readonly keyInput: GainNode;
  readonly ready: Promise<void>;
  /** Seconds of delay: 0, or about 85 ms in Linear phase. */
  readonly latency: number;
  readonly tail: number;
  load(state: BelebState): void;
  save(): BelebState;
  setBand(band: Band): void;
  removeBand(id: number): void;
  setMode(mode: PhaseMode): void;
  setAutoGain(on: boolean): void;
  setOutDb(db: number): void;
  /** Plug a node in as the external key (null unplugs). */
  setKey(node: AudioNode | null): void;
  /** Compare: crossfade (20 ms) to the untouched input (delayed to match in Linear phase). */
  setBypass(on: boolean): void;
  readonly bypassed: boolean;
  /** Meter replies per second (default 30; 0 stops them, e.g. when the UI is hidden). */
  setMeterRate(hz: number): void;
  /** Analysers on the input (pre) and output (post), made on first call. */
  analysers(): { pre: AnalyserNode; post: AnalyserNode };
  on(fn: (m: BelebMeterReply) => void): () => void;
  dispose(): void;
}

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

export function createBelebNode(ctx: BaseAudioContext, opts: { state?: BelebState } = {}): BelebNode {
  const input = ctx.createGain(), output = ctx.createGain(), keyInput = ctx.createGain();
  // wet: the worklet's output; dry: the input through a delay that matches the latency (for bypass).
  const wet = ctx.createGain(), dry = ctx.createGain(), dryDelay = ctx.createDelay(1);
  dry.gain.value = 0;
  input.connect(output);
  input.connect(dryDelay).connect(dry).connect(output);
  wet.connect(output);
  let bypassed = false;
  let mirror: BelebState = parseState(opts.state ?? EMPTY_STATE);
  let node: AudioWorkletNode | null = null;
  let disposed = false;
  let key: AudioNode | null = null;
  let an: { pre: AnalyserNode; post: AnalyserNode } | null = null;
  const queue: BelebMessage[] = [{ t: 'load', state: mirror }];
  const listeners = new Set<(m: BelebMeterReply) => void>();
  const send = (m: BelebMessage) => { if (node) node.port.postMessage(m); else queue.push(m); };

  let p = loaded.get(ctx);
  if (!p) { p = ctx.audioWorklet.addModule(workletUrl); loaded.set(ctx, p); }
  const ready = p.then(() => {
    if (disposed) return;
    node = new AudioWorkletNode(ctx, 'beleb-eq', {
      numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2],
      channelCount: 2, channelCountMode: 'explicit', processorOptions: { messages: queue.splice(0) },
    });
    node.port.onmessage = (e: MessageEvent<BelebMeterReply>) => { for (const f of listeners) f(e.data); };
    input.connect(node, 0, 0);
    keyInput.connect(node, 0, 1);
    node.connect(wet);
    input.disconnect(output);
  });

  const api: BelebNode = {
    input, output, keyInput, ready,
    get latency() { return mirror.mode === 'linear' ? LIN_LATENCY / ctx.sampleRate : 0; },
    tail: 0,
    load(state) { mirror = parseState(state); send({ t: 'load', state: mirror }); },
    save() { return structuredClone(mirror); },
    setBand(band) {
      const i = mirror.bands.findIndex((b) => b.id === band.id);
      if (i >= 0) mirror.bands[i] = structuredClone(band); else mirror.bands.push(structuredClone(band));
      send({ t: 'band', band });
    },
    removeBand(id) { mirror.bands = mirror.bands.filter((b) => b.id !== id); send({ t: 'remove', id }); },
    setMode(mode) { mirror.mode = mode; send({ t: 'mode', mode }); if (bypassed) dryDelay.delayTime.setValueAtTime(api.latency, ctx.currentTime); },
    setAutoGain(on) { mirror.autoGain = on; send({ t: 'auto', on }); },
    setOutDb(db) { mirror.outDb = db; send({ t: 'out', db }); },
    setKey(n) {
      if (key) { try { key.disconnect(keyInput); } catch { /* gone */ } }
      key = n;
      if (n) n.connect(keyInput);
    },
    get bypassed() { return bypassed; },
    setBypass(on) {
      bypassed = on;
      const t = ctx.currentTime;
      dryDelay.delayTime.setValueAtTime(api.latency, t);
      wet.gain.setTargetAtTime(on ? 0 : 1, t, 0.006);
      dry.gain.setTargetAtTime(on ? 1 : 0, t, 0.006);
    },
    setMeterRate(hz) { send({ t: 'rate', hz }); },
    analysers() {
      if (!an) {
        const mk = () => { const a = ctx.createAnalyser(); a.fftSize = 4096; a.smoothingTimeConstant = 0.75; a.minDecibels = -100; a.maxDecibels = 0; return a; };
        an = { pre: mk(), post: mk() };
        input.connect(an.pre); output.connect(an.post);
      }
      return an;
    },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() {
      disposed = true;
      listeners.clear();
      api.setKey(null);
      try { input.disconnect(); output.disconnect(); keyInput.disconnect(); node?.disconnect(); wet.disconnect(); dry.disconnect(); dryDelay.disconnect(); an?.pre.disconnect(); an?.post.disconnect(); } catch { /* already gone */ }
      node?.port.close();
    },
  };
  return api;
}
