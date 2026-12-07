// What runs on the audio thread, as a plain class: one FxRack, an optional nobon (macro tool) on a beat clock, and the
// message protocol the page's node (node.ts) speaks. worklet.ts only wraps this, so the protocol is tested in bun.
import { effectByType } from './effects/index';
import { type MacroDef, Nobon, type Modulation, type NobonLfo, type NobonMod, type NobonState, streamCommand, transitionById } from './macro';
import { FxRack, type RackState, parseRack } from './rack';
import { fromUnit, toUnit } from '../synths/engine/types';

/**
 * A CV input bound to a slot param (the Playground's cables). `gate`: above 0.3 sets the param's last option (a
 * choice) or its max, else its first / min; edges reach the effect, so a gate on `catch` catches on the rising edge.
 * `mod`: added to the knob in its 0..1 control space (log params move by octaves), clamped.
 */
export interface CvBinding { id: string; slot: string; param: string; kind: 'gate' | 'mod' }

/** Page -> audio thread. Times are beats on the host clock. */
export type HostMessage =
  | { t: 'load'; rack: RackState }
  | { t: 'param'; slot: string; id: string; v: number }
  | { t: 'on'; slot: string; on: boolean }
  | { t: 'mix'; slot: string; v: number }
  | { t: 'out'; db: number }
  /** Tempo and a beat anchor: `beat` is the beat at audio frame `frame` (omit both to keep the phase). */
  | { t: 'clock'; bpm: number; beat?: number; frame?: number }
  | { t: 'macros'; state: NobonState | { version: 1; macros: MacroDef[] } }
  | { t: 'macro'; id: string; v: number }
  | { t: 'ramp'; id: string; from: number; to: number; start: number; end: number; shape?: string }
  | { t: 'hold'; id: string; v?: number }
  | { t: 'release'; id: string }
  | { t: 'modulate'; id: string; mod: Modulation | null }
  /** nobon's LFOs on one knob (cosoc), replacing its list; depth fades in and out. */
  | { t: 'lfos'; id: string; lfos: NobonLfo[] }
  /** An external CV into one knob (cevec), -1..1; NaN unplugs. */
  | { t: 'cv'; id: string; v: number }
  | { t: 'launch'; transition: string; bars?: number; quantize?: number; at?: number }
  | { t: 'command'; name: string }
  | { t: 'reset' };

/** Audio thread -> page. */
export type HostReply =
  | { t: 'values'; beat: number; values: Record<string, number>; mods?: Record<string, NobonMod> }
  | { t: 'launched'; transition: string; start: number; end: number }
  | { t: 'error'; message: string };

const TICK = 32;

export class RackHost {
  readonly rack: FxRack;
  nobon: Nobon | null = null;
  private bpm = 120;
  private anchorBeat = 0;
  private anchorFrame = 0;
  private sinceReport = 0;
  private cv: CvBinding[] = [];
  private cvLast: number[] = [];

  constructor(readonly sampleRate: number, private readonly reply: (m: HostReply) => void = () => {}) {
    this.rack = new FxRack(sampleRate, effectByType);
  }

  beatAt(frame: number): number { return this.anchorBeat + ((frame - this.anchorFrame) / this.sampleRate) * (this.bpm / 60); }

  handle(m: HostMessage, frame: number): void {
    try {
      switch (m.t) {
        case 'load': this.rack.load(parseRack(m.rack)); break;
        case 'param': {
          this.rack.setParam(m.slot, m.id, m.v);
          // A knob turned while a mod cable is plugged in: re-apply knob + CV.
          this.cv.forEach((b, i) => { if (b.kind === 'mod' && b.slot === m.slot && b.param === m.id) { this.cvLast[i] = NaN; } });
          break;
        }
        case 'on': this.rack.setOn(m.slot, m.on); break;
        case 'mix': this.rack.setMix(m.slot, m.v); break;
        case 'out': this.rack.setOutDb(m.db); break;
        case 'clock': {
          const beat = m.beat ?? this.beatAt(frame);
          this.anchorFrame = m.frame ?? frame; this.anchorBeat = beat;
          this.bpm = Math.max(1, m.bpm);
          this.rack.setTempo(this.bpm);
          if (this.nobon) this.nobon.bpm = this.bpm;
          break;
        }
        case 'macros': {
          this.nobon = new Nobon(this.rack);
          this.nobon.bpm = this.bpm;
          if ('values' in m.state) this.nobon.load(m.state); else for (const d of m.state.macros) this.nobon.define(d);
          break;
        }
        case 'macro': this.need().set(m.id, m.v); break;
        case 'ramp': this.need().ramp(m.id, m.from, m.to, m.start, m.end, (m.shape ?? 'linear') as never); break;
        case 'hold': this.need().hold(m.id, m.v); break;
        case 'release': this.need().release(m.id, this.beatAt(frame)); break;
        case 'modulate': this.need().modulate(m.id, m.mod); break;
        case 'lfos': this.need().setLfos(m.id, m.lfos); break;
        case 'cv': this.need().cv(m.id, m.v); break;
        case 'launch': {
          const t = transitionById(m.transition);
          if (!t) throw new Error(`no transition ${m.transition}`);
          const r = this.need().launch(t, m.at ?? this.beatAt(frame), { bars: m.bars, quantize: m.quantize });
          this.reply({ t: 'launched', transition: t.id, ...r });
          break;
        }
        case 'command': {
          const r = streamCommand(this.need(), m.name, this.beatAt(frame));
          if (!r) throw new Error(`no command ${m.name}`);
          this.reply({ t: 'launched', ...r });
          break;
        }
        case 'reset': this.nobon?.reset(); break;
      }
    } catch (e) {
      this.reply({ t: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Bind CV inputs (in order: input 1, 2, … of the worklet). */
  bindCv(b: readonly CvBinding[]): void { this.cv = [...b]; this.cvLast = b.map(() => NaN); }
  get cvBindings(): readonly CvBinding[] { return this.cv; }

  /**
   * One CV reading per input for this block (block rate: 128 frames, under 3 ms; every param is smoothed in its
   * effect, so the steps never reach the sound). NaN means unplugged: the knob's own value applies.
   */
  applyCv(values: readonly number[]): void {
    this.cv.forEach((b, i) => {
      const raw = values[i];
      const def = this.rack.defOf(b.slot);
      const spec = def?.params.find((p) => p.id === b.param);
      if (!spec) return;
      const plugged = raw !== undefined && Number.isFinite(raw);
      if (!plugged) {
        if (!Number.isNaN(this.cvLast[i]!)) { this.cvLast[i] = NaN; this.rack.setParamLive(b.slot, b.param, this.rack.getParam(b.slot, b.param) ?? spec.default); }
        return;
      }
      let v: number;
      if (b.kind === 'gate') v = raw > 0.3 ? spec.max : spec.min;
      else {
        const knob = this.rack.getParam(b.slot, b.param) ?? spec.default;
        v = fromUnit(spec, Math.min(1, Math.max(0, toUnit(spec, knob) + raw)));
      }
      if (v === this.cvLast[i]) return;
      this.cvLast[i] = v;
      this.rack.setParamLive(b.slot, b.param, v);
    });
  }

  /** Process one block in place; `frame` is the audio frame of its first sample. */
  process(l: Float32Array, r: Float32Array, n: number, frame: number): void {
    const nb = this.nobon;
    if (nb) {
      // Tick the macros every 32 frames, processing the block in sub-blocks so param changes land on time.
      for (let i = 0; i < n; i += TICK) {
        const k = Math.min(TICK, n - i);
        nb.tick(this.beatAt(frame + i));
        this.rack.process(l.subarray(i, i + k), r.subarray(i, i + k), k);
      }
      this.sinceReport += n;
      if (this.sinceReport >= this.sampleRate / 30) {
        this.sinceReport = 0;
        const mods = nb.modulation();
        this.reply({ t: 'values', beat: this.beatAt(frame), values: nb.values(), ...(Object.keys(mods).length ? { mods } : {}) });
      }
    } else this.rack.process(l, r, n);
  }

  private need(): Nobon {
    if (!this.nobon) throw new Error('nobon: send macros first');
    return this.nobon;
  }
}
