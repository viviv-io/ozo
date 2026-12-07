// pipip's key for gigig: the song's own key when it names one ("A minor"), else a guess from its notes (pitched
// channels only, each note weighted by its length in rows). Declared as "pipip: A minor" while the page is open.
import type { TrackerSong } from '../synths/chip/song';
import { patternNotes } from '../pipip/derive';
import { engineKeys, guessKeyName, readKey } from './engineKey';

const UNPITCHED = /noise|dpcm|pcm|drum|sample/i;

export function pipipKeyText(song: TrackerSong, channelNames: readonly string[]): { text: string; guessed: boolean } | null {
  if (song.key && readKey(song.key)) return { text: song.key, guessed: false };
  const notes: { pitch: number; weight: number }[] = [];
  song.channels.forEach((c, ch) => {
    if (UNPITCHED.test(channelNames[ch] ?? '')) return;
    for (const id of Object.keys(c.patterns)) for (const n of patternNotes(song, ch, id)) notes.push({ pitch: n.pitch, weight: Math.min(16, n.len) });
  });
  const g = notes.length >= 6 ? guessKeyName(notes) : null;
  return g ? { text: g, guessed: true } : null;
}

/** Declare (or take back with null) pipip's key. */
export function declarePipipKey(song: TrackerSong | null, channelNames: readonly string[] = []): void {
  const k = song ? pipipKeyText(song, channelNames) : null;
  engineKeys.declare('pipip', k?.guessed ? 'pipip, by its notes' : 'pipip', k?.text ?? null);
}
