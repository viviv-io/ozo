// Reverse delay: the input is recorded continuously, and every window of `length` is played back backwards. A
// playback head started at time s reads the line at delay 2p + 1 for p = 0..len-1, which walks backwards through
// the len samples written just before s. Two heads alternate, each starting `fade` before the last one ends, with
// sin^2/cos^2 fades that sum to one, so window joins don't click or dip. A window's length is latched when its head
// starts, so moving the length knob changes the next window, never the one playing.
//
// Feedback sends the output back into the line (DC-blocked, soft-clipped), so each repeat flips direction again.
// Blend mixes in a plain forward echo at the same length.
import { DcBlock, DelayLine, type EffectDef, type EffectDsp, type ParamSpec, SYNC_DIVISIONS, SYNC_LABELS, Smoother, smoothers, snapAll } from '../core';
import { MAX_RING, ringCap } from './multitap';

const MAX_SEC = 4;
const FADE_MS = 10;

export const REVERSE_PARAMS: readonly ParamSpec[] = [
  { id: 'length', label: 'Length', group: 'Reverse', min: 20, max: 2000, step: 0.1, default: 400, unit: 'ms', curve: 'log' },
  { id: 'sync', label: 'Sync', group: 'Reverse', min: 0, max: 1, step: 1, default: 0, options: ['Free', 'Sync'] },
  { id: 'div', label: 'Note', group: 'Reverse', min: 0, max: SYNC_LABELS.length - 1, step: 1, default: 8, options: SYNC_LABELS },
  { id: 'feedback', label: 'Feedback', group: 'Reverse', min: 0, max: 0.8, step: 0.01, default: 0.25 },
  { id: 'blend', label: 'Forward', group: 'Reverse', min: 0, max: 1, step: 0.01, default: 0 },
];

interface Head { on: boolean; pos: number; len: number; fade: number }

/** Gain of a head at position p in a window of len with fades of f: sin^2 in, cos^2 out. */
export function headGain(p: number, len: number, f: number): number {
  if (p < f) return Math.sin((Math.PI / 2) * (p / f)) ** 2;
  const q = p - (len - f);
  if (q > 0) return Math.cos((Math.PI / 2) * (q / f)) ** 2;
  return 1;
}

class ReverseDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private lineL: DelayLine; private lineR: DelayLine;
  private dcL: DcBlock; private dcR: DcBlock;
  private heads: Head[] = [{ on: false, pos: 0, len: 0, fade: 0 }, { on: false, pos: 0, len: 0, fade: 0 }];
  private untilNext = 0;
  private len: Smoother;          // window length in samples (latched per head; glides for the forward echo)
  private bpm = 120;
  private raw = { length: 400, sync: 0, div: 8 };
  private readonly maxLen: number;

  constructor(private readonly sr: number) {
    this.s = smoothers(sr, REVERSE_PARAMS);
    this.maxLen = MAX_SEC * sr;
    this.lineL = new DelayLine(2 * this.maxLen + 8); this.lineR = new DelayLine(2 * this.maxLen + 8);
    this.dcL = new DcBlock(sr); this.dcR = new DcBlock(sr);
    this.len = new Smoother(sr, 0.4 * sr, 120);
  }

  private retime(): void {
    const sec = this.raw.sync >= 0.5 ? (SYNC_DIVISIONS[Math.round(this.raw.div)]!.beats * 60) / this.bpm : this.raw.length / 1000;
    this.len.set(Math.min(this.maxLen, Math.max(0.02 * this.sr, sec * this.sr)));
  }
  setParam(id: string, v: number): void {
    if (id === 'length' || id === 'sync' || id === 'div') { this.raw[id] = v; this.retime(); }
    this.s[id]?.set(v);
  }
  setTempo(bpm: number): void { this.bpm = Math.max(20, Math.min(400, bpm)); this.retime(); }

  private startHead(): void {
    const h = this.heads[0]!.on ? this.heads[1]! : this.heads[0]!;
    h.on = true; h.pos = 0; h.len = Math.round(this.len.value);
    h.fade = Math.max(1, Math.min(Math.round((FADE_MS / 1000) * this.sr), Math.floor(h.len / 4)));
    this.untilNext = h.len - h.fade;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const { lineL, lineR, heads } = this;
    const sFb = this.s.feedback!, sBl = this.s.blend!;
    // A sample comes back after 0..2 windows (1 on average); cap on 1.5 windows so long windows still die in MAX_RING.
    const cap = ringCap((1.5 * Math.max(this.len.value, this.len.goal)) / this.sr);
    for (let i = 0; i < n; i++) {
      const fb = Math.min(sFb.next(), cap), bl = sBl.next(), len = this.len.next();
      if (this.untilNext <= 0) this.startHead();
      this.untilNext--;
      let revL = 0, revR = 0;
      for (const h of heads) {
        if (!h.on) continue;
        const g = headGain(h.pos, h.len, h.fade), d = 2 * h.pos + 1;
        revL += g * lineL.tap(d); revR += g * lineR.tap(d);
        if (++h.pos >= h.len) h.on = false;
      }
      let oL = revL, oR = revR;
      if (bl > 0) { oL += (lineL.read(len) - revL) * bl; oR += (lineR.read(len) - revR) * bl; }
      lineL.write(l[i]! + Math.tanh(this.dcL.run(fb * oL)));
      lineR.write(r[i]! + Math.tanh(this.dcR.run(fb * oR)));
      l[i] = oL; r[i] = oR;
    }
  }

  snap(): void { snapAll(this.s); this.len.setNow(this.len.goal); }
  reset(): void {
    this.lineL.clear(); this.lineR.clear(); this.dcL.clear(); this.dcR.clear();
    for (const h of this.heads) h.on = false;
    this.untilNext = 0;
  }
}

export const REVERSE: EffectDef = {
  type: 'reverse', name: 'Reverse', line: 'Plays each slice of time backwards, with feedback and an optional forward echo.',
  params: REVERSE_PARAMS, tail: MAX_RING, create: (sr) => new ReverseDsp(sr),
};
