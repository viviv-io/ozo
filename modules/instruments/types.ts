// What the Instruments page and Keys need from an engine: the shared SynthEngine contract, plus a pitch wheel when the
// engine has one. Every engine in the registry meets it.
import type { SynthEngine } from '../synths/engine/types';

export type Playable = SynthEngine & {
  /** Pitch bend in semitones for every sounding and new note. Optional. */
  pitchBend?(semitones: number): void;
};

/** One note of a preview phrase. Times in beats. */
export interface PhraseNote { at: number; dur: number; note: number; vel?: number }
export interface Phrase { bpm: number; notes: readonly PhraseNote[] }
