// Streams Session: MixGraph + MIDI pipe/ring + generative engines + cue bus(role).
// Labs createDawSession architecture folded into product Streams (owner 10 Dec 2026).

import type { SynthEngine } from '../../synths/engine/types';
import { StreamMixGraph } from './graph';
import { MidiPipe } from './midi-pipe/pipe';
import { makeSynthMidiSink } from './midi-pipe/sink-synth';
import { SessionSequencer } from './seq/sequencer';
import { SESSION_TRACKS, type SessionTrackDef } from './tracks';

export type HostableEngine = SynthEngine & {
  hostIn?(ctx: AudioContext, dest: AudioNode): void;
};

export interface SessionSourceRuntime {
  def: SessionTrackDef;
  engine: HostableEngine;
}

export interface StreamSession {
  ctx: AudioContext;
  graph: StreamMixGraph;
  pipe: MidiPipe;
  sequencer: SessionSequencer;
  sources: SessionSourceRuntime[];
  resume(): Promise<void>;
  /** Audition via MIDI pipe (channel→source), not a side noteOn. */
  audition(sourceId: string): void;
  dispose(): void;
}

async function createEngine(kind: SessionTrackDef['engineId']): Promise<HostableEngine> {
  switch (kind) {
    case 'drums': {
      const { DrumMachine } = await import('../../synths/drums/engine');
      return new DrumMachine();
    }
    case 'three-osc': {
      const { ThreeOscSynth } = await import('../../synths/three-osc/engine');
      return new ThreeOscSynth();
    }
    case 'wavetable': {
      const { WavetableSynth } = await import('../../synths/wavetable/engine');
      return new WavetableSynth();
    }
    case 'additive': {
      const { AdditiveSynth } = await import('../../synths/additive/engine');
      return new AdditiveSynth();
    }
    default:
      throw new Error(`unknown session engine: ${kind as string}`);
  }
}

/** Boot Streams Session: shared ctx, MixGraph (incl. bus:cue), MIDI pipe drain, engines hostIn. */
export async function createStreamSession(): Promise<StreamSession> {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  const graph = new StreamMixGraph(ctx);
  const pipe = new MidiPipe();
  pipe.startAudioDrain(ctx);
  const sources: SessionSourceRuntime[] = [];

  for (const def of SESSION_TRACKS) {
    const engine = await createEngine(def.engineId);
    const stripIn = graph.sourceInput(def.sourceId);
    if (!engine.hostIn) {
      throw new Error(`${def.engineId}: missing hostIn — cannot join Streams Session graph`);
    }
    engine.hostIn(ctx, stripIn);
    engine.start();
    await engine.ready.catch(() => {});
    if (def.preset) {
      try {
        engine.loadPreset(def.preset);
      } catch {
        /* preset optional */
      }
    }
    pipe.registerSource(
      makeSynthMidiSink(engine, {
        sourceId: def.sourceId,
        midiChannels: [def.midiChannel],
        acceptGmAny: def.acceptGmAny,
      }),
    );
    sources.push({ def, engine });
  }

  const sequencer = new SessionSequencer(pipe);

  const dispose = () => {
    sequencer.stop();
    pipe.stopDrain();
    for (const s of sources) {
      try {
        s.engine.allOff();
      } catch {
        /* */
      }
      pipe.unregisterSource(s.def.sourceId);
    }
    graph.dispose();
    if (ctx.state !== 'closed') void ctx.close().catch(() => {});
  };

  return {
    ctx,
    graph,
    pipe,
    sequencer,
    sources,
    async resume() {
      if (ctx.state === 'suspended') await ctx.resume();
    },
    audition(sourceId: string) {
      const s = sources.find((x) => x.def.sourceId === sourceId);
      if (!s) return;
      const ch = s.def.midiChannel;
      const note = s.def.auditionNote;
      pipe.injectNoteOn(ch, note, 108);
      window.setTimeout(() => pipe.injectNoteOff(ch, note), 280);
    },
    dispose,
  };
}
