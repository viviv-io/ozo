// senes's edits as pure functions: each takes the song (and what is selected) and returns a DawEdit for
// DawModel.edit, or null when there is nothing to do. The keymap (keys.ts) and the page call these; a second window
// sends the same edit to the window that plays.
import { BAR, arrangementNotes, type ArrClip, type DawClip, type DawNote, type DawSong } from './song';
import type { DawEdit } from './transport';

let seq = 0;
const nid = (base: string) => `${base}~${Date.now().toString(36)}${(seq++).toString(36)}`;

/** ⌘D on an arrangement clip: a copy right after it. */
export function duplicateArr(song: DawSong, id: string): DawEdit | null {
  const a = song.arrangement.find((c) => c.id === id);
  return a ? { arrangement: [...song.arrangement, { ...a, id: nid(a.id), start: a.start + a.length }] } : null;
}

/** ⌘D on a session slot: the clip copied into the next empty slot below it on that track (a new clip, so editing
 *  one leaves the other). Null when the slot is empty or no slot below is free. */
export function duplicateSlot(song: DawSong, t: number, s: number): (DawEdit & { to: { t: number; s: number } }) | null {
  const id = song.slots[t]?.[s];
  const c = id ? song.clips[id] : null;
  if (!c) return null;
  const free = song.slots[t]!.findIndex((x, i) => i > s && !x);
  if (free < 0) return null;
  const copy: DawClip = { ...c, id: nid(c.id), name: `${c.name} 2`, notes: c.notes.map((x) => ({ ...x })) };
  const slots = song.slots.map((row, i) => (i === t ? row.map((x, j) => (j === free ? copy.id : x)) : row));
  return { clips: { [copy.id]: copy }, slots, to: { t, s: free } };
}

/** ⌘E: split an arrangement clip at a beat (inside it, not at an end). */
export function splitArr(song: DawSong, id: string, at: number): DawEdit | null {
  const a = song.arrangement.find((c) => c.id === id);
  if (!a || at <= a.start + 1e-6 || at >= a.start + a.length - 1e-6) return null;
  const left: ArrClip = { ...a, length: at - a.start };
  const right: ArrClip = { ...a, id: nid(a.id), start: at, length: a.start + a.length - at, offset: a.offset + (at - a.start) };
  return { arrangement: song.arrangement.flatMap((c) => (c.id === id ? [left, right] : [c])) };
}

/** ⌘J: consolidate. The selected clip and every clip touching it in a row on its track become one new clip holding
 *  exactly the notes that played there (loops written out, cuts kept). */
export function consolidateArr(song: DawSong, id: string): (DawEdit & { clip: string }) | null {
  const a = song.arrangement.find((c) => c.id === id);
  if (!a) return null;
  const row = song.arrangement.filter((c) => c.track === a.track && !c.off).sort((x, y) => x.start - y.start);
  let lo = a.start, hi = a.start + a.length;
  for (let grew = true; grew;) {
    grew = false;
    for (const c of row) {
      const end = c.start + c.length;
      if (c.start <= hi + 1e-6 && end >= lo - 1e-6 && (c.start < lo - 1e-6 || end > hi + 1e-6)) { lo = Math.min(lo, c.start); hi = Math.max(hi, end); grew = true; }
    }
  }
  const parts = row.filter((c) => c.start >= lo - 1e-6 && c.start + c.length <= hi + 1e-6);
  if (parts.length < 2) return null;
  const notes: DawNote[] = arrangementNotes(song, a.track, lo, hi).map((x) => ({ t: x.at - lo, len: x.off - x.at, note: x.note, vel: x.vel }));
  const clip: DawClip = { id: nid('joined'), name: `${song.clips[a.clip]?.name ?? 'Clip'} (joined)`, length: hi - lo, notes };
  const keep = song.arrangement.filter((c) => !parts.includes(c));
  return { clips: { [clip.id]: clip }, arrangement: [...keep, { id: nid('arr'), track: a.track, start: lo, length: hi - lo, clip: clip.id, offset: 0 }], clip: clip.id };
}

/** 0: deactivate an arrangement clip, or activate it again. */
export function toggleArr(song: DawSong, id: string): DawEdit | null {
  return song.arrangement.some((c) => c.id === id) ? { arrangement: song.arrangement.map((c) => (c.id === id ? { ...c, off: !c.off } : c)) } : null;
}

/** ⌘L: the loop brace round the selected arrangement clip. */
export function loopTo(song: DawSong, id: string): DawEdit | null {
  const a = song.arrangement.find((c) => c.id === id);
  return a ? { loop: { start: a.start, end: a.start + a.length } } : null;
}

/** ⌘R: rename a clip (in every place it is used). */
export function renameClip(song: DawSong, clipId: string, name: string): DawEdit | null {
  const c = song.clips[clipId];
  const n = name.trim();
  return c && n && n !== c.name ? { clips: { [clipId]: { ...c, name: n.slice(0, 40) } } } : null;
}

/** ⌘U: quantise a clip's note starts to a grid (default a sixteenth), keeping lengths; notes stay inside the clip. */
export function quantiseClip(song: DawSong, clipId: string, grid = BAR / 16): DawEdit | null {
  const c = song.clips[clipId];
  if (!c) return null;
  const notes = c.notes.map((x) => ({ ...x, t: Math.min(c.length - grid, Math.max(0, Math.round(x.t / grid) * grid)) }));
  return notes.some((x, i) => x.t !== c.notes[i]!.t) ? { clips: { [clipId]: { ...c, notes } } } : null;
}

/** Replace a clip's notes (the piano roll). */
export function setNotes(song: DawSong, clipId: string, notes: DawNote[]): DawEdit | null {
  const c = song.clips[clipId];
  return c ? { clips: { [clipId]: { ...c, notes } } } : null;
}
