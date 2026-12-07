// Create's checks: real music through the theory package (every note fits the chord under it, bass on the chord roots),
// refine without starting over (lock, try another, busier is the same idea fuller), arrange, undo, and the library slots.

import { describe, expect, test } from 'bun:test';
import { commit, redo, start, undo } from './history';
import { suggestSlot } from './library';
import { MOODS, PART_IDS, applyMood, chordAt, events, layout, moodFromWord, moveSection, newSong, progressionOf, setPart, sparkMe, tryAnother, type Song } from './song';
import { SCALES, theory } from './theory';

const notesOf = (song: Song, p: 'bass' | 'chords' | 'melody' | 'texture') =>
  song.sections.flatMap((_, i) => { const e = events(song, p, i); return e.kind === 'notes' ? e.notes.filter((n) => n.midi >= 0) : []; });

describe('the theory package seam', () => {
  test('every mood gets one of the package\'s tagged progressions, realised in the key', () => {
    for (const m of MOODS) {
      const song = applyMood(newSong(4), m);
      const prog = progressionOf(song);
      expect(prog.id).toBeTruthy();
      expect(prog.chords.length).toBeGreaterThan(0);
      for (const c of prog.chords) expect(c.pcs.length).toBeGreaterThanOrEqual(3);
    }
  });
  test('Dark in B harmonic minor no longer gives the old Bm, A#dim, G, A#dim', () => {
    for (let seed = 0; seed < 40; seed++) {
      const names = progressionOf({ ...newSong(1, 'dark', 11), parts: { ...newSong(1).parts, chords: { ...newSong(1).parts.chords, seed } } }).chords.map((c) => c.symbol).join(' ');
      expect(names).not.toBe('Bm A#° G A#°');
      expect(names).not.toBe('Bm A#dim G A#dim');
    }
  });
});

describe('real music (the package\'s meaning of agree)', () => {
  const fits = (song: Song) => {
    const th = theory(), lay = layout(song), bad: string[] = [];
    song.sections.forEach((s, i) => {
      for (const p of ['bass', 'chords', 'melody', 'texture'] as const) {
        const e = events(song, p, i); if (e.kind !== 'notes') continue;
        for (const n of e.notes) {
          if (n.midi < 0) continue;
          const ch = chordAt(song, Math.floor(n.step / 16)), pc = ((n.midi % 12) + 12) % 12;
          const ok = p === 'chords' ? ch.pcs.includes(pc)
            : p === 'bass' ? ch.pcs.includes(pc) || th.inKey(n.midi, song.root, song.scale) || th.chordScale(ch.pcs, song.root, song.scale).includes(pc)
            : th.chordScale(ch.pcs, song.root, song.scale).includes(pc) || ch.pcs.includes(pc);
          if (!ok) bad.push(`${p} ${n.midi} at ${lay.sections[i].startBar}+${n.step} over ${ch.symbol}`);
        }
      }
    });
    return bad;
  };
  for (const scale of SCALES) for (const seed of [1, 7, 99]) {
    test(`every note fits its chord: ${scale.id}, seed ${seed}`, () => {
      expect(fits({ ...newSong(seed), scale: scale.id, root: seed % 12 })).toEqual([]);
    });
  }
  test('a bass note on a chord change is that chord\'s root', () => {
    for (const seed of [2, 3, 4]) for (const busy of [0.1, 0.5, 0.95]) {
      const song = setPart(newSong(seed), 'bass', { busy });
      const per = progressionOf(song).bars * 16;
      song.sections.forEach((s, i) => {
        const e = events(song, 'bass', i); if (e.kind !== 'notes') throw new Error('bass makes notes');
        expect(e.notes.some((n) => n.step === 0)).toBe(true);
        for (let st = 0; st < s.bars * 16; st += per) {
          const first = e.notes.find((n) => n.step === st);
          if (first) expect(((first.midi % 12) + 12) % 12).toBe(chordAt(song, st / 16).rootPc);
        }
      });
    }
  });
  test('melody stays in a singable range', () => {
    for (const n of notesOf(newSong(11), 'melody')) { expect(n.midi).toBeGreaterThanOrEqual(64); expect(n.midi).toBeLessThanOrEqual(84); }
  });
});

describe('refine, not restart', () => {
  test('the same song makes the same notes', () => {
    expect(JSON.stringify(events(newSong(4), 'melody', 2))).toBe(JSON.stringify(events(newSong(4), 'melody', 2)));
  });
  test('busier plays more, sparser plays less', () => {
    const count = (busy: number) => PART_IDS.map((p) => { const e = events(setPart(newSong(9), p, { busy }), p, 2); return e.kind === 'hits' ? e.hits.length : e.notes.length; });
    const lo = count(0.05), hi = count(0.95);
    PART_IDS.forEach((p, i) => expect(hi[i]).toBeGreaterThan(lo[i]));
  });
  test('a locked part keeps its idea through Spark me and Try another', () => {
    const song = setPart(newSong(3), 'melody', { locked: true });
    const after = tryAnother(sparkMe(song, 77, true), 'melody', 123);
    expect(after.parts.melody.seed).toBe(song.parts.melody.seed);
    expect(after.parts.bass.seed).not.toBe(song.parts.bass.seed);
  });
  test('Spark me can keep the mood, key and tempo', () => {
    const song = newSong(3), kept = sparkMe(song, 5, true);
    expect([kept.root, kept.scale, kept.tempo]).toEqual([song.root, song.scale, song.tempo]);
  });
  test('a build ends on a drum roll', () => {
    const song = newSong(1), i = song.sections.findIndex((s) => s.kind === 'build');
    const e = events(song, 'beat', i); if (e.kind !== 'hits') throw new Error();
    const last = song.sections[i].bars * 16;
    expect(e.hits.filter((h) => h.drum === 'snare' && h.step >= last - 8).length).toBeGreaterThanOrEqual(8);
  });
});

describe('arrange and undo', () => {
  test('sections move', () => {
    const song = newSong(1), moved = moveSection(song, 0, 3);
    expect(moved.sections[3].id).toBe(song.sections[0].id);
    expect(moved.sections.length).toBe(song.sections.length);
    expect(moveSection(song, 0, 99)).toBe(song);
  });
  test('undo and redo walk the history; slider drags merge into one step', () => {
    let h = start(1);
    h = commit(h, 2, 'a', 0); h = commit(h, 3, 'a', 100); h = commit(h, 4, 'b', 200);
    expect(h.past).toEqual([1, 3]);
    h = undo(h); expect(h.present).toBe(3);
    h = undo(h); expect(h.present).toBe(1);
    h = redo(h); expect(h.present).toBe(3);
    h = commit(h, 9); expect(h.future).toEqual([]);
  });
});

describe('the spark and your sounds', () => {
  test('words find a mood', () => {
    expect(moodFromWord('jungle').id).toBe('rolling');
    expect(moodFromWord('rainy').id).toBe('chill');
    expect(MOODS.map((m) => m.id)).toContain(moodFromWord('xyzzy').id); // any word gives some mood
  });
  test('library sounds land in a likely part', () => {
    expect(suggestSlot({ kind: 'kick', name: 'x', pool: 'frommars' })).toEqual({ part: 'beat', drum: 'kick' });
    expect(suggestSlot({ kind: 'syn', name: 'Reese Fog', pool: 'staging' })).toEqual({ part: 'bass' });
    expect(suggestSlot({ kind: 'syn', name: 'Bloom Pad', pool: 'staging' })).toEqual({ part: 'chords' });
    expect(suggestSlot({ kind: 'texture', name: 'hiss', pool: 'frommars' })).toEqual({ part: 'texture' });
  });
});
