// senes (code name daw): the song helpers and the transport, with simulated time and a recording target.
import { describe, expect, test } from 'bun:test';
import { manualTimer, type NoteTarget } from '../sequencer';
import { BAR, SECTION_COLORS, arrangementNotes, clipAt, demoSong, lowTideSong, loopNotes, nextBoundary, sectionColor, songLength, type DawSong } from './song';
import { DawTransport } from './transport';

function rig(song: DawSong = lowTideSong()) {
  let t = 0;
  const notes: { track: number; note: number; at: number; off?: number }[] = [];
  const target = (track: number): NoteTarget => ({
    noteOn: (note, _v, at) => { notes.push({ track, note, at }); },
    noteOff: (note, at) => { const n = [...notes].reverse().find((x) => x.track === track && x.note === note && x.off === undefined); if (n) n.off = at; },
  });
  const tr = new DawTransport({ song, now: () => t, target, timer: manualTimer() });
  const run = (seconds: number) => { const end = t + seconds; while (t < end) { t = Math.min(end, t + 0.025); tr.scheduler.tick(); tr.update(); } };
  const beatsToS = (beats: number) => (beats * 60) / song.bpm;
  return { tr, notes, run, beatsToS, now: () => t, song };
}

describe('song helpers', () => {
  test('the demo song, Static Bloom: B harmonic minor at 145, seven engines, the six sections in Structure colours', () => {
    const s = demoSong();
    expect(s.bpm).toBe(145);
    expect(s.tracks.map((t) => `${t.instrument}:${t.preset}`)).toEqual([
      'drums:Deep Halftime', 'sub37:Wobble Wub', 'fm:Iron Bass', 'macro-osc:Choir Pad', 'granular:Shimmer', 'resonator:Glass Mallets', 'texture:Static storm',
    ]);
    expect(s.tracks[4]!.feed).toBe(1);
    expect(s.scenes.map((x) => x.name)).toEqual(['Intro', 'Build', 'Drop', 'Half time', 'Drop 2', 'Outro']);
    expect(s.scenes.map((x) => x.color)).toEqual([SECTION_COLORS.Intro, SECTION_COLORS.Build, SECTION_COLORS.Drop, SECTION_COLORS['Half time'], SECTION_COLORS.Drop, SECTION_COLORS.Outro]);
    expect(songLength(s)).toBe(80 * BAR);
    expect(s.arrangement.every((c) => s.clips[c.clip])).toBe(true);
    // every slot points at a clip, every note is inside its clip and a valid MIDI note
    for (const row of s.slots) for (const id of row) if (id) expect(s.clips[id]).toBeDefined();
    for (const c of Object.values(s.clips)) for (const x of c.notes) {
      expect(x.t).toBeGreaterThanOrEqual(0); expect(x.t).toBeLessThan(c.length);
      expect(x.note).toBeGreaterThanOrEqual(0); expect(x.note).toBeLessThan(128);
      expect(x.vel).toBeGreaterThan(0); expect(x.vel).toBeLessThanOrEqual(1);
    }
    // held notes (chords, sub, stabs; not the glitch ramps) stay in B harmonic minor: B C# D E F# G A#
    const scale = new Set([11, 1, 2, 4, 6, 7, 10]);
    for (const id of ['s-drop', 's-half', 'p-intro', 'p-half', 'b-slow', 'g-drop']) {
      for (const x of s.clips[id]!.notes.filter((x) => x.len >= 0.2)) expect(scale.has(x.note % 12)).toBe(true);
    }
    // the twinkle layer: within two octaves of the C3 dusud reads, swelling through the build, a sparkle into each drop
    const tw = ['t-intro', 't-build', 't-drop', 't-half', 't-drop2', 't-outro'];
    expect(s.slots[4]).toEqual(tw);
    for (const id of tw) for (const x of s.clips[id]!.notes) expect(Math.abs(x.note - 48)).toBeLessThanOrEqual(24);
    const build = s.clips['t-build']!.notes, per = [0, 1, 2, 3].map((c) => build.filter((x) => x.t >= c * 8 && x.t < c * 8 + 8).length);
    expect(per[1]!).toBeGreaterThan(per[0]!); expect(per[2]!).toBeGreaterThan(per[1]!); expect(per[3]!).toBeGreaterThan(per[2]!);
    const last = build.filter((x) => x.t >= 30);
    expect(last.at(-1)!.vel).toBeGreaterThan(last[0]!.vel); // the sparkle rises into the drop
    expect(s.tracks[4]!.params?.['pitch.rand']).toBe(24);
    // the sub sits low; the drop is half time: kick on 1, snare on 3
    expect(Math.max(...s.clips['s-drop']!.notes.filter((x) => x.len > 0.5).map((x) => x.note))).toBeLessThan(48);
    const beat = s.clips['d-drop']!.notes;
    expect(beat.some((x) => x.t === 0 && x.note === 36)).toBe(true);
    expect(beat.some((x) => x.t === 2 && x.note === 38)).toBe(true);
    expect(beat.some((x) => x.t === 1 && x.note === 38)).toBe(false);
    // busy drops: at least 6 hits a second at 145 BPM; a gap of half a beat before each drop
    expect(beat.length / (16 * 60 / 145)).toBeGreaterThanOrEqual(6);
    for (const id of ['d-build', 's-build', 'p-build', 't-build', 'x-build']) {
      const c = s.clips[id]!;
      expect(Math.max(...c.notes.map((x) => x.t + x.len))).toBeLessThanOrEqual(c.length - 0.5 + 1e-9);
    }
  });
  test('section colours follow the Structure Legend by kind', () => {
    expect(sectionColor('Drop 2')).toBe(SECTION_COLORS.Drop);
    expect(sectionColor('Breakdown')).toBe(SECTION_COLORS.Breakdown);
    expect(sectionColor('Break')).toBe(SECTION_COLORS.Break);
    expect(sectionColor('Half time break')).toBe(SECTION_COLORS['Half time']);
    expect(sectionColor('Wander')).toBeNull();
  });
  test('Low tide (the fixture): four tracks, six scenes named by the structure legend, a whole arrangement', () => {
    const s = lowTideSong();
    expect(s.tracks.map((t) => t.instrument)).toEqual(['drums', 'sub37', 'wavetable', 'three-osc']);
    expect(s.scenes.map((x) => x.name)).toEqual(['Intro', 'Verse', 'Build', 'Drop', 'Break', 'Outro']);
    expect(clipAt(s, 1, 0)).toBeNull();
    expect(clipAt(s, 1, 3)?.name).toBe('Push');
    expect(songLength(s)).toBe(80 * BAR);
    expect(s.arrangement.every((c) => s.clips[c.clip])).toBe(true);
  });
  test('loop notes repeat every clip length and stay inside their window', () => {
    const clip = { id: 'c', name: 'c', length: 4, notes: [{ t: 0, len: 1, note: 60, vel: 1 }, { t: 2, len: 4, note: 62, vel: 1 }] };
    expect(loopNotes(clip, 0, 0, 12).map((n) => n.at)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(loopNotes(clip, 1, 0, 8).map((n) => n.at)).toEqual([1, 3, 5, 7]);
    const cut = loopNotes(clip, 0, 0, 8, 0, 7);
    expect(cut.at(-1)).toEqual({ at: 6, off: 7, note: 62, vel: 1 });
  });
  test('arrangement notes come from the clips placed on that track', () => {
    const s = lowTideSong();
    const verseBass = arrangementNotes(s, 1, 8 * BAR, 9 * BAR);
    expect(verseBass.map((n) => n.note)).toEqual([33]);
    expect(arrangementNotes(s, 1, 0, 8 * BAR)).toEqual([]); // no bass in the intro
  });
  test('launch boundaries', () => {
    expect(nextBoundary(0, 4)).toBe(0);
    expect(nextBoundary(0.1, 4)).toBe(4);
    expect(nextBoundary(5, 1)).toBe(5);
    expect(nextBoundary(5.2, 0)).toBe(5.2);
  });
});

describe('transport: session', () => {
  test('a launch waits for the next bar, then loops its clip', () => {
    const { tr, notes, run, beatsToS } = rig();
    tr.play();
    run(beatsToS(1));
    tr.launch(1, 1); // bass, verse
    expect(tr.view().tracks[1]!.next).toEqual({ scene: 1 });
    run(beatsToS(3.5));
    const bass = notes.filter((n) => n.track === 1);
    expect(bass.length).toBeGreaterThan(0);
    expect(bass[0]!.at).toBeCloseTo(0.06 + beatsToS(4), 5);
    expect(tr.view().tracks[1]!.playing?.scene).toBe(1);
  });
  test('scene launch starts every clip of the scene together and stops the tracks with none', () => {
    const { tr, notes, run, beatsToS } = rig();
    tr.launchScene(3); // drop, from stopped: starts at once
    run(beatsToS(4));
    const first = (track: number) => notes.find((n) => n.track === track)!.at;
    expect(first(0)).toBeCloseTo(first(1), 6);
    expect(first(0)).toBeCloseTo(0.06, 5);
    const v = tr.view();
    expect(v.tracks.map((x) => x.playing?.scene)).toEqual([3, 3, 3, 3]);
    tr.launchScene(4); // break: no bass clip, so bass stops
    expect(tr.view().tracks[1]!.next).toBe('stop');
    run(beatsToS(4));
    expect(tr.view().tracks[1]!.playing).toBeNull();
  });
  test('stop all on the boundary; no notes after it; no hanging notes', () => {
    const { tr, notes, run, beatsToS, now } = rig();
    tr.launchScene(1);
    run(beatsToS(5));
    tr.stopAll();
    run(beatsToS(8));
    const lastOn = Math.max(...notes.map((n) => n.at));
    expect(lastOn).toBeLessThan(0.06 + beatsToS(8) + 1e-6);
    tr.stop();
    expect(notes.every((n) => n.off !== undefined && n.off <= now() + 1)).toBe(true);
  });
  test('quantise 0 launches at once (after what is already sent)', () => {
    const { tr, notes, run, beatsToS } = rig();
    tr.quant = 0;
    tr.play();
    run(beatsToS(1.3));
    tr.launch(2, 0);
    run(0.3);
    const pad = notes.filter((n) => n.track === 2);
    expect(pad[0]!.at).toBeLessThan(0.06 + beatsToS(1.3) + 0.2);
  });
  test('mute and solo decide which tracks sound', () => {
    const { tr, notes, run, beatsToS } = rig();
    tr.soloed[1] = true;
    tr.launchScene(3);
    run(beatsToS(8));
    expect(new Set(notes.map((n) => n.track))).toEqual(new Set([1]));
  });
});

describe('transport: arrangement', () => {
  test('plays the arrangement from a position, and the loop brace wraps', () => {
    const song = lowTideSong();
    song.loop = { start: 8 * BAR, end: 10 * BAR };
    const { tr, notes, run, beatsToS } = rig(song);
    tr.play(8 * BAR);
    run(beatsToS(12));
    expect(tr.view().pos).toBeGreaterThanOrEqual(8 * BAR);
    expect(tr.view().pos).toBeLessThan(10 * BAR);
    // the verse starts at the loop start (bar 9): its bass root A1 plays there and again after the wrap
    const roots = notes.filter((n) => n.track === 1 && n.note === 33).map((n) => n.at);
    expect(roots.length).toBe(2);
    expect(roots[1]! - roots[0]!).toBeCloseTo(beatsToS(2 * BAR), 5);
  });
  test('a launched clip takes its track off the arrangement until back to arrangement', () => {
    const { tr, run, beatsToS } = rig();
    tr.play(0);
    run(beatsToS(1));
    tr.launch(1, 3);
    run(beatsToS(4));
    expect(tr.view().tracks[1]!.followsArr).toBe(false);
    expect(tr.view().tracks[0]!.followsArr).toBe(true);
    tr.backToArrangement();
    run(beatsToS(4));
    expect(tr.view().tracks[1]!.followsArr).toBe(true);
  });
});

describe('transport: record session into the arrangement', () => {
  test('each launch is written where it played and replaces what was under it', () => {
    const song = lowTideSong();
    song.arrangement = [{ id: 'old', track: 1, start: 0, length: 64, clip: 'b-outro', offset: 0 }];
    const { tr, run, beatsToS } = rig(song);
    tr.setRecording(true);
    tr.launchScene(1); // verse at song beat 0
    run(beatsToS(8 * BAR - 0.5));
    tr.launchScene(3); // drop at bar 8 (beat 32)
    run(beatsToS(4 * BAR + 0.5));
    tr.stop();
    const bass = song.arrangement.filter((c) => c.track === 1).sort((a, b) => a.start - b.start);
    expect(bass.map((c) => c.clip)).toEqual(['b-verse', 'b-drop', 'b-outro']);
    expect(bass[0]!.start).toBeCloseTo(0, 3);
    expect(bass[0]!.length).toBeCloseTo(32, 3);
    expect(bass[1]!.start).toBeCloseTo(32, 3);
    expect(Math.abs(bass[1]!.length - 16)).toBeLessThan(0.5);
    // the old clip keeps only what lay after the recording, starting where it left off
    expect(bass[2]!.start).toBeCloseTo(bass[1]!.start + bass[1]!.length, 3);
    expect(bass[2]!.offset).toBeCloseTo(bass[2]!.start, 3);
    expect(song.arrangement.filter((c) => c.track === 0).map((c) => c.clip)).toEqual(['d-verse', 'd-drop']);
  });
  test('the recorded arrangement plays back the same notes', () => {
    const song = lowTideSong();
    song.arrangement = [];
    const a = rig(song);
    a.tr.setRecording(true);
    a.tr.launchScene(3);
    a.run(a.beatsToS(4 * BAR));
    a.tr.stop();
    const live = a.notes.filter((n) => n.track === 1).map((n) => +(n.at - 0.06).toFixed(4));
    a.tr.setRecording(false);
    const b = rig(song);
    b.tr.play(0);
    b.run(b.beatsToS(4 * BAR));
    const back = b.notes.filter((n) => n.track === 1).map((n) => +(n.at - 0.06).toFixed(4));
    expect(back.slice(0, live.length - 1)).toEqual(live.slice(0, live.length - 1));
  });
});
