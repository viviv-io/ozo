// A beleb slot for a strip or a master (the stream cockpit's `sound.eq`, 8 Dec 2026): { input, output } that is a
// plain wire while its state does nothing (no worklet, no cost), and loads beleb (node.ts, its worklet fetched only
// then) the first time the state has a band that acts. Live changes go to the running EQ (its params glide, so no
// clicks); going in or out of the EQ crossfades 20 ms between the wire and the EQ, and a dropped EQ is freed.
import { type BelebState, hasGain, parseState } from './design';
import type { BelebNode } from './node';

/** Whether a state changes the sound at all: an on band that cuts, notches or passes (always shapes), a gain band
 *  with gain or dynamics, or an output gain. Flat or empty is false (the slot stays a wire). */
export function eqActive(s: BelebState | null | undefined): boolean {
  if (!s) return false;
  if (Math.abs(s.outDb) > 1e-3) return true;
  return s.bands.some((b) => b.on && (!hasGain(b.type) || Math.abs(b.gain) > 1e-3 || (b.dyn.on && Math.abs(b.dyn.range) > 1e-3)));
}

/** What a new state asks of a slot: nothing (same), go to the wire, load the EQ, or update the running one. */
export type EqStep = 'same' | 'wire' | 'create' | 'update';
export function eqStep(was: BelebState | null, running: boolean, next: BelebState | null | undefined): EqStep {
  const n = next ? parseState(next) : null;
  if (JSON.stringify(n) === JSON.stringify(was)) return 'same';
  if (!eqActive(n)) return running ? 'wire' : 'same';
  return running ? 'update' : 'create';
}

const XF = 0.006;

export class EqSlot {
  readonly input: GainNode;
  readonly output: GainNode;
  private wire: GainNode;
  private wet: GainNode;
  private node: BelebNode | null = null;
  private loading = false;
  private state: BelebState | null = null;
  private gen = 0;
  private gone = false;

  constructor(private ctx: BaseAudioContext, state?: BelebState | null) {
    this.input = ctx.createGain(); this.output = ctx.createGain();
    this.wire = ctx.createGain(); this.wet = ctx.createGain(); this.wet.gain.value = 0;
    this.input.connect(this.wire).connect(this.output);
    this.wet.connect(this.output);
    if (state) this.set(state);
  }

  /** Whether beleb is running here now (tests and the HUD). */
  get running(): boolean { return !!this.node; }

  set(next: BelebState | null | undefined): void {
    const step = eqStep(this.state, !!this.node || this.loading, next);
    this.state = next ? parseState(next) : null;
    if (step === 'same' || this.gone) return;
    const gen = ++this.gen, t = this.ctx.currentTime;
    if (step === 'wire') {
      this.wire.gain.setTargetAtTime(1, t, XF); this.wet.gain.setTargetAtTime(0, t, XF);
      setTimeout(() => { if (gen !== this.gen || eqActive(this.state)) return; this.free(); }, 200);
      return;
    }
    if (step === 'update' && this.node) { this.node.load(this.state!); this.toWet(); return; }
    if (this.loading) return; // the load in flight applies the latest state when it lands
    this.loading = true;
    void import('./node').then(async ({ createBelebNode }) => {
      this.loading = false;
      if (this.gone || !eqActive(this.state)) return;
      const n = (this.node = createBelebNode(this.ctx, { state: this.state! }));
      this.input.connect(n.input); n.output.connect(this.wet);
      await n.ready;
      if (this.node === n && eqActive(this.state)) { n.load(this.state!); this.toWet(); }
    }).catch(() => { this.loading = false; /* no EQ: the wire stays */ });
  }

  private toWet(): void { const t = this.ctx.currentTime; this.wet.gain.setTargetAtTime(1, t, XF); this.wire.gain.setTargetAtTime(0, t, XF); }
  private free(): void {
    const n = this.node; this.node = null;
    if (!n) return;
    try { this.input.disconnect(n.input); n.output.disconnect(this.wet); } catch { /* gone */ }
    n.dispose();
  }

  dispose(): void { this.gone = true; this.free(); try { this.input.disconnect(); this.output.disconnect(); this.wire.disconnect(); this.wet.disconnect(); } catch { /* gone */ } }
}
