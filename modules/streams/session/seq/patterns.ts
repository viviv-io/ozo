/** Multi-track MIDI clips for Streams Session sequencer → MidiPipe. */
import { VOICE_NOTE } from '../midi-pipe/gm';

export interface ClipNote {
  step: number;
  note: number;
  velocity: number;
  length: number;
}

export interface SessionClip {
  id: string;
  name: string;
  steps: number;
  notes: readonly ClipNote[];
}

const kick = VOICE_NOTE.kick;
const snare = VOICE_NOTE.snare;
const ch = VOICE_NOTE.chh;
const oh = VOICE_NOTE.ohh;

export const CLIPS: readonly SessionClip[] = [
  {
    id: 'kit-groove',
    name: 'Kit groove',
    steps: 16,
    notes: [
      { step: 0, note: kick, velocity: 110, length: 1 },
      { step: 4, note: snare, velocity: 100, length: 1 },
      { step: 8, note: kick, velocity: 105, length: 1 },
      { step: 10, note: kick, velocity: 80, length: 1 },
      { step: 12, note: snare, velocity: 108, length: 1 },
      { step: 0, note: ch, velocity: 70, length: 1 },
      { step: 2, note: ch, velocity: 55, length: 1 },
      { step: 4, note: ch, velocity: 70, length: 1 },
      { step: 6, note: ch, velocity: 55, length: 1 },
      { step: 8, note: ch, velocity: 70, length: 1 },
      { step: 10, note: ch, velocity: 55, length: 1 },
      { step: 12, note: oh, velocity: 75, length: 1 },
      { step: 14, note: ch, velocity: 55, length: 1 },
    ],
  },
  {
    id: 'bass-acid',
    name: 'Acid line',
    steps: 16,
    notes: [
      { step: 0, note: 36, velocity: 100, length: 1 },
      { step: 3, note: 36, velocity: 70, length: 1 },
      { step: 4, note: 39, velocity: 95, length: 1 },
      { step: 6, note: 36, velocity: 80, length: 1 },
      { step: 8, note: 41, velocity: 100, length: 2 },
      { step: 12, note: 36, velocity: 90, length: 1 },
      { step: 14, note: 43, velocity: 85, length: 1 },
    ],
  },
  {
    id: 'pad-pulse',
    name: 'Pad pulse',
    steps: 16,
    notes: [
      { step: 0, note: 60, velocity: 70, length: 8 },
      { step: 8, note: 67, velocity: 65, length: 8 },
    ],
  },
  {
    id: 'glass-hits',
    name: 'Glass hits',
    steps: 16,
    notes: [
      { step: 0, note: 72, velocity: 80, length: 2 },
      { step: 4, note: 76, velocity: 70, length: 2 },
      { step: 8, note: 79, velocity: 75, length: 2 },
      { step: 12, note: 72, velocity: 65, length: 2 },
    ],
  },
] as const;

export const clipById = (id: string): SessionClip | undefined => CLIPS.find((c) => c.id === id);
