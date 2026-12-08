// The server's side of the stream's sound (sound.ts): the settings every stream page polls, and the liked mixes.
// Saving goes through the functions it is given, so the tests run without files.
import { mergeSound, readLike, readSound, type SoundLike, type StreamSound } from './sound';

/** Likes kept at most (the newest). */
export const LIKES_MAX = 500;

export class SoundStore {
  private s: StreamSound;
  private likesNow: SoundLike[];
  /** Bumps on every change, so a page can tell a new sound from the one it has. */
  seq = 0;
  constructor(initial: unknown, likes: unknown, private save: (s: StreamSound) => void = () => {}, private saveLikes: (l: SoundLike[]) => void = () => {}, private now: () => number = Date.now) {
    this.s = readSound(initial);
    this.likesNow = (Array.isArray(likes) ? likes : []).map(readLike).filter((x): x is SoundLike => !!x).slice(-LIKES_MAX);
  }
  get(): StreamSound { return this.s; }
  /** A partial patch merged on, saved; returns the result. */
  set(patch: unknown): StreamSound { this.s = mergeSound(this.s, patch); this.seq++; this.save(this.s); return this.s; }

  likes(): SoundLike[] { return [...this.likesNow].sort((a, b) => b.at.localeCompare(a.at)); }
  /** "This sounds good": the sound now with what was playing; the oldest go past LIKES_MAX. */
  like(context: Partial<SoundLike['context']>, note: unknown): SoundLike {
    const t = this.now();
    const raw = { id: `${t.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`, at: new Date(t).toISOString(), sound: this.s, context, note: typeof note === 'string' ? note.slice(0, 500) : '' };
    const l = readLike(raw)!;
    this.likesNow.push(l);
    if (this.likesNow.length > LIKES_MAX) this.likesNow = this.likesNow.slice(-LIKES_MAX);
    this.saveLikes(this.likesNow);
    return l;
  }
  /** Remove one like; false when there is none by that id. */
  unlike(id: string): boolean {
    const n = this.likesNow.length;
    this.likesNow = this.likesNow.filter((l) => l.id !== id);
    if (this.likesNow.length === n) return false;
    this.saveLikes(this.likesNow);
    return true;
  }
}
