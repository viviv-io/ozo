// The sampler voice's AudioWorklet: one processor per voice, reading samples shared by every processor in the audio
// thread. Plain JavaScript with no imports, because a worklet module is loaded on its own. `SamplerCore` is the whole
// reader and runs in tests too (processor.d.ts has its types).
//
// A sample arrives once as { type: 'sample', id, rate, mips } on any node's port and is kept for all voices. `mips`
// is per channel a list of levels: level 0 is the sample, level L is it low-passed and decimated by 2^L (dsp.ts
// buildMips). Reading up by more than an octave uses the level that keeps the step at or under 2 source frames, so
// pitching up to +24 st stays clean. Each level is read with 4-point cubic (Hermite) interpolation.
//
// Loops cross-fade: over the last `xfade` frames before the loop end the voice blends in the frames just before the
// loop start (equal power), so the jump back lands on exactly the sample it was fading into and nothing clicks.

const SAMPLES = new Map();
/** Frames of fade at a start or end point that cuts into the sound (about 1.5 ms at 44.1 kHz). */
const EDGE = 64;

function hermite(d, i, f) {
  const n = d.length;
  const xm1 = d[i > 0 ? i - 1 : 0], x0 = d[i] ?? 0, x1 = d[i + 1 < n ? i + 1 : n - 1] ?? 0, x2 = d[i + 2 < n ? i + 2 : n - 1] ?? 0;
  const c = (x1 - xm1) * 0.5;
  const v = x0 - x1;
  const w = c + v;
  const a = w + v + (x2 - x0) * 0.5;
  const b = w + a;
  return (((a * f) - b) * f + c) * f + x0;
}

class SamplerCore {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.sample = null;
    this.pos = 0;
    this.ended = false;
    this.opts = null;
  }

  static store(m) { SAMPLES.set(m.id, m); }
  static has(id) { return SAMPLES.has(id); }
  static drop(id) { SAMPLES.delete(id); }

  /** { id, start, end, loop, loopStart, loopEnd, xfade } in level-0 frames. */
  begin(o) {
    const s = SAMPLES.get(o.id);
    this.sample = s || null;
    if (!s) { this.ended = true; return; }
    const len = s.mips[0][0].length;
    const start = Math.max(0, Math.min(len - 1, Math.floor(o.start || 0)));
    const end = Math.max(start + 1, Math.min(len, Math.floor(o.end || len)));
    let loop = !!o.loop, ls = Math.max(start, Math.min(end - 1, Math.floor(o.loopStart ?? start))), le = Math.max(ls + 1, Math.min(end, Math.floor(o.loopEnd ?? end)));
    if (le - ls < 8) loop = false;
    // The fade reads the frames before the loop start, so it can be no longer than what lies between start and loop start.
    const xfade = loop ? Math.max(0, Math.min(Math.floor(o.xfade || 0), ls - start, le - ls)) : 0;
    this.opts = { start, end, loop, ls, le, xfade, fadeIn: start > 0 };
    this.pos = start;
    this.ended = false;
  }

  /** One channel, level `lv`, at level-0 position `p`. */
  read(ch, lv, p) {
    const m = this.sample.mips[Math.min(ch, this.sample.mips.length - 1)][lv];
    const q = p / (1 << lv);
    const i = Math.floor(q);
    return hermite(m, i, q - i);
  }

  tap(ch, la, lb, t, p) {
    return t === 0 ? this.read(ch, la, p) : this.read(ch, la, p) * (1 - t) + this.read(ch, lb, p) * t;
  }

  /** Fills `outs` (one Float32Array per output channel) at `rate` level-0 frames per output frame. */
  render(outs, rate) {
    const n = outs[0].length;
    if (this.ended || !this.sample) { for (const o of outs) o.fill(0); return false; }
    const { start, end, loop, ls, le, xfade, fadeIn } = this.opts;
    const levels = this.sample.mips[0].length;
    const r = Math.max(1e-6, rate);
    // Levels per block (rate is k-rate): above the sample's own rate, blend the two levels around log2(rate), so the
    // step on the upper one is at most one frame (no aliasing) and the top end fades smoothly as the pitch rises.
    const l2 = r > 1 ? Math.log2(r) : 0;
    const la = Math.min(levels - 1, Math.floor(l2)), lb = Math.min(levels - 1, la + 1);
    const t = lb === la ? 0 : l2 - Math.floor(l2);
    const chans = this.sample.mips.length;
    const loopLen = le - ls;
    for (let k = 0; k < n; k++) {
      if (this.ended) { for (const o of outs) o[k] = 0; continue; }
      const p = this.pos;
      let g = 1;
      if (fadeIn && p - start < EDGE) g = Math.max(0, (p - start) / EDGE);
      if (!loop && end - p < EDGE) g = Math.min(g, Math.max(0, (end - p) / EDGE));
      for (let c = 0; c < outs.length; c++) {
        const ch = Math.min(c, chans - 1);
        let v;
        if (loop && xfade > 0 && p >= le - xfade) {
          const w = (p - (le - xfade)) / xfade;
          v = this.tap(ch, la, lb, t, p) * Math.cos(w * Math.PI / 2) + this.tap(ch, la, lb, t, p - loopLen) * Math.sin(w * Math.PI / 2);
        } else v = this.tap(ch, la, lb, t, p);
        outs[c][k] = v * g;
      }
      let next = p + r;
      if (loop) { while (next >= le) next -= loopLen; }
      else if (next >= end) this.ended = true;
      this.pos = next;
    }
    return !this.ended;
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  class SamplerVoice extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [{ name: 'rate', defaultValue: 1, minValue: 0.001, maxValue: 64, automationRate: 'k-rate' }];
    }
    constructor(options) {
      super();
      const o = (options && options.processorOptions) || {};
      this.loader = !!o.loader;
      this.core = new SamplerCore(sampleRate);
      this.stopped = false;
      this.told = false;
      if (o.voice) this.core.begin(o.voice);
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'sample') { SamplerCore.store(m); this.port.postMessage({ type: 'stored', id: m.id }); }
        else if (m.type === 'drop') SamplerCore.drop(m.id);
        else if (m.type === 'end') this.stopped = true;
      };
    }
    process(_inputs, outputs, params) {
      if (this.stopped) return false;
      if (this.loader) return true;
      const outs = outputs[0];
      if (!outs || !outs.length) return true;
      const playing = this.core.render(outs, params.rate[0]);
      if (!playing && !this.told) { this.told = true; this.port.postMessage({ type: 'ended' }); }
      return true;
    }
  }
  registerProcessor('sampler-voice', SamplerVoice);
}

export { SamplerCore, hermite };
