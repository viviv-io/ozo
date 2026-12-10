// Streams Session track roster: product generative engines on MixGraph source strips.
// Includes MIDI channel map for the pipe (labs midi-pipe channel→source).

export type SessionEngineKind = 'drums' | 'three-osc' | 'wavetable' | 'additive';

export interface SessionTrackDef {
  engineId: SessionEngineKind;
  sourceId: string;
  label: string;
  bus: 'bus:drums' | 'bus:music';
  /** 0-based MIDI channel for MidiPipe route. */
  midiChannel: number;
  acceptGmAny?: boolean;
  preset?: string;
  auditionNote: number;
  /** Default clip id when sequencer is armed. */
  clipId: string;
}

/** Drum MIDI channel (GM channel 10 → 0-based 9), matching labs DRUM_MIDI_CH. */
export const SESSION_DRUM_CH = 9;

/** Primary instrument tracks for Streams Session. */
export const SESSION_TRACKS: readonly SessionTrackDef[] = [
  {
    engineId: 'drums',
    sourceId: 'source:drum-machine',
    label: 'drums',
    bus: 'bus:drums',
    midiChannel: SESSION_DRUM_CH,
    acceptGmAny: true,
    auditionNote: 36,
    clipId: 'kit-groove',
  },
  {
    engineId: 'three-osc',
    sourceId: 'source:bassline',
    label: 'bass',
    bus: 'bus:music',
    midiChannel: 0,
    preset: 'Round Bass',
    auditionNote: 36,
    clipId: 'bass-acid',
  },
  {
    engineId: 'wavetable',
    sourceId: 'source:wavetable-synth',
    label: 'wave',
    bus: 'bus:music',
    midiChannel: 1,
    preset: 'Thin Pulse Pad',
    auditionNote: 60,
    clipId: 'pad-pulse',
  },
  {
    engineId: 'additive',
    sourceId: 'source:additive-synth',
    label: 'add',
    bus: 'bus:music',
    midiChannel: 2,
    preset: 'Glass Pad',
    auditionNote: 64,
    clipId: 'glass-hits',
  },
] as const;
