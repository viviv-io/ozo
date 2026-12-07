// The messages between beleb's page-side node (node.ts) and its worklet (worklet.ts), and the handler both the
// worklet and the tests use. Pure.
import type { Band, BelebState, PhaseMode } from './design';
import type { BelebDsp } from './dsp';

export type BelebMessage =
  | { t: 'load'; state: BelebState }
  | { t: 'band'; band: Band }
  | { t: 'remove'; id: number }
  | { t: 'mode'; mode: PhaseMode }
  | { t: 'auto'; on: boolean }
  | { t: 'out'; db: number }
  /** Meter replies per second (0 stops them). */
  | { t: 'rate'; hz: number };

export interface BelebMeterReply {
  t: 'meter';
  /** Dynamic gain per slot (dB). */
  dyn: number[];
  /** Detected level per slot (dBFS). */
  level: number[];
  /** Auto-gain trim (dB). */
  auto: number;
  /** Latency in samples. */
  latency: number;
}

/** Apply one message to a dsp; returns a new meter rate when the message set one. */
export function handle(d: BelebDsp, m: BelebMessage, first = false): number | undefined {
  switch (m.t) {
    case 'load': d.load(m.state); if (first) d.snap(); return;
    case 'band': d.setBand(m.band); return;
    case 'remove': d.removeBand(m.id); return;
    case 'mode': d.setMode(m.mode); return;
    case 'auto': d.setAutoGain(m.on); return;
    case 'out': d.setOutDb(m.db); return;
    case 'rate': return Math.max(0, Math.min(60, m.hz));
  }
}
