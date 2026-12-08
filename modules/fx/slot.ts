// A strip's effects on the stream page (8 Dec 2026, the owner: "give me a plus here so I can attach multiple effects
// directly to an instrument"): a kerek rack (node.ts) behind a fixed { input, output }, like the EQ's EqSlot, so it is
// wired once and changed live. A plain wire until the strip has effects; the rack (and its worklet) loads only then,
// and the switch between the wire and the rack is a short crossfade, never a click. A rack whose effects are all
// removed fades back to the wire and is let go.
import { EMPTY_RACK, type RackState } from './rack';
import type { RackNode } from './node';

const FADE = 0.03;
const same = (a: RackState | null, b: RackState | null) => JSON.stringify(a ?? EMPTY_RACK) === JSON.stringify(b ?? EMPTY_RACK);

export class FxSlot {
  readonly input: GainNode;
  readonly output: GainNode;
  private dry: GainNode;
  private wet: GainNode;
  private node: RackNode | null = null;
  private loading: Promise<void> | null = null;
  private state: RackState | null = null;
  private gone = false;

  constructor(private ctx: BaseAudioContext, rack?: RackState | null) {
    this.input = ctx.createGain(); this.output = ctx.createGain();
    this.dry = ctx.createGain(); this.wet = ctx.createGain(); this.wet.gain.value = 0;
    this.input.connect(this.dry).connect(this.output);
    this.wet.connect(this.output);
    if (rack) this.set(rack);
  }

  /** Whether a rack runs here now (tests and the HUD). */
  get running(): boolean { return !!this.node; }

  set(rack: RackState | null | undefined): void {
    const next = rack && rack.slots.length ? rack : null;
    if (same(this.state, next) || this.gone) return;
    this.state = next;
    if (!next) { this.fade(false); return; }
    if (this.node) { this.node.load(next); this.fade(true); return; }
    this.loading ??= import('./node').then(({ createRackNode }) => {
      if (this.gone) return;
      const n = createRackNode(this.ctx, { rack: this.state ?? EMPTY_RACK });
      this.input.connect(n.input); n.output.connect(this.wet);
      this.node = n;
      if (this.state) { n.load(this.state); this.fade(true); }
    }).catch(() => { /* no worklet here: the strip stays dry */ }).finally(() => { this.loading = null; });
  }

  /** The tempo for synced effects (delays in beats). */
  clock(bpm: number): void { try { this.node?.clock(bpm); } catch { /* not loaded */ } }

  private fade(toRack: boolean): void {
    const t = this.ctx.currentTime;
    this.dry.gain.setTargetAtTime(toRack ? 0 : 1, t, FADE / 3);
    this.wet.gain.setTargetAtTime(toRack ? 1 : 0, t, FADE / 3);
  }

  dispose(): void {
    this.gone = true;
    const n = this.node; this.node = null;
    setTimeout(() => { try { this.input.disconnect(); this.dry.disconnect(); this.wet.disconnect(); n?.input.disconnect(); n?.output.disconnect(); } catch { /* gone */ } }, 200);
  }
}
