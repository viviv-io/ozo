/**
 * A tiny stand-in for the Web Audio API, enough to run FlowSource's scheduler
 * in bun:test. AudioParams throw on non-finite values and on exponential ramps
 * to zero or below, as browsers do, so a bad number fails the test instead of
 * silently killing the scheduler.
 */
function check(v: number, what: string): void {
  if (!Number.isFinite(v)) throw new RangeError(`${what}: non-finite value ${v}`);
}

class FakeParam {
  value: number;
  events = 0;
  /** Every automation call, in order (the modom stage tests read it). */
  log: { kind: string; v: number; t: number }[] = [];
  constructor(v = 0) { this.value = v; }
  setValueAtTime(v: number, t: number) { check(v, 'setValueAtTime'); check(t, 'time'); this.value = v; this.events++; this.log.push({ kind: 'set', v, t }); return this; }
  linearRampToValueAtTime(v: number, t: number) { check(v, 'linearRamp'); check(t, 'time'); this.value = v; this.events++; this.log.push({ kind: 'ramp', v, t }); return this; }
  exponentialRampToValueAtTime(v: number, t: number) {
    check(v, 'expRamp'); check(t, 'time');
    if (v <= 0) throw new RangeError('expRamp to <= 0');
    this.value = v; this.events++; return this;
  }
  setTargetAtTime(v: number, t: number, c: number) { check(v, 'setTarget'); check(t, 'time'); check(c, 'timeConstant'); this.value = v; this.events++; return this; }
  cancelScheduledValues(t: number) { check(t, 'time'); this.log = this.log.filter((e) => e.t < t); return this; }
}

class FakeNode {
  connected = 0;
  constructor(public ctx: FakeContext) { ctx.nodes += 1; }
  connect<T>(n: T): T { this.connected += 1; return n; }
  disconnect() {}
}

class FakeSource extends FakeNode {
  frequency = new FakeParam(440);
  detune = new FakeParam(0);
  playbackRate = new FakeParam(1);
  type = 'sine';
  buffer: unknown = null;
  loop = false;
  start(t = 0) { check(t, 'start'); this.ctx.started += 1; }
  stop(t = 0) { check(t, 'stop'); this.ctx.stopped += 1; }
}

export class FakeContext {
  currentTime = 0;
  sampleRate = 8000;
  state: AudioContextState = 'running';
  nodes = 0;
  started = 0;
  stopped = 0;
  destination = new FakeNode(this);
  onstatechange: (() => void) | null = null;
  createGain() { return Object.assign(new FakeNode(this), { gain: new FakeParam(1) }); }
  createBiquadFilter() { return Object.assign(new FakeNode(this), { type: 'lowpass', frequency: new FakeParam(350), Q: new FakeParam(1), gain: new FakeParam(0) }); }
  createWaveShaper() { return Object.assign(new FakeNode(this), { curve: null as Float32Array | null, oversample: 'none' }); }
  createChannelSplitter() { return new FakeNode(this); }
  createDelay() { return Object.assign(new FakeNode(this), { delayTime: new FakeParam(0) }); }
  createConvolver() { return Object.assign(new FakeNode(this), { buffer: null }); }
  createDynamicsCompressor() {
    return Object.assign(new FakeNode(this), { threshold: new FakeParam(), ratio: new FakeParam(), knee: new FakeParam(), attack: new FakeParam(), release: new FakeParam() });
  }
  createAnalyser() {
    return Object.assign(new FakeNode(this), {
      fftSize: 2048, frequencyBinCount: 1024, smoothingTimeConstant: 0, minDecibels: 0, maxDecibels: 0,
      getByteFrequencyData() {}, getFloatTimeDomainData() {},
    });
  }
  createStereoPanner() { return Object.assign(new FakeNode(this), { pan: new FakeParam(0) }); }
  createChannelMerger() { return new FakeNode(this); }
  createOscillator() { return new FakeSource(this); }
  createBufferSource() { return new FakeSource(this); }
  createBuffer(channels: number, length: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { getChannelData: (c: number) => data[c], length, numberOfChannels: channels };
  }
  async resume() { this.state = 'running'; }
  async suspend() { this.state = 'suspended'; }
  async close() { this.state = 'closed'; }
}
