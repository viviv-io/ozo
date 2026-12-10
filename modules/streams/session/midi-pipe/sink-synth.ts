/**
 * Wrap a SynthEngine as a SourceMidiSink for the Streams MIDI pipe.
 * Ported from labs demo-shell midi-pipe/sink-synth.ts (CC learn deferred — note path first).
 */
import type { SynthEngine } from '../../../synths/engine/types';
import type { SourceMidiSink } from './route';

/** Build a channel→source sink over a SynthEngine (melodic or drum). */
export function makeSynthMidiSink(
  engine: SynthEngine,
  opts: {
    sourceId: string;
    midiChannels: readonly number[];
    acceptGmAny?: boolean;
  },
): SourceMidiSink {
  return {
    sourceId: opts.sourceId,
    midiChannels: opts.midiChannels,
    acceptGmAny: opts.acceptGmAny,
    noteOn(note, velocity) {
      engine.start();
      engine.noteOn(note, velocity);
    },
    noteOff(note) {
      engine.noteOff(note);
    },
    controlChange(controller, value) {
      if (controller === 7) engine.setVolume(value / 127);
    },
  };
}
