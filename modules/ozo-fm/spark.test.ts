// ozo factory, the generated station (spark.ts, stations.ts): songs rolled from the clock, about 3 minutes each.
import { describe, expect, it } from 'bun:test';
import { rollArrangement, barsFor, totalBars } from '../create/arrange';
import { SONG_SECONDS, sparkSong } from './spark';
import { EPOCH, StationDriver, positionAt, stationById, stationSchedule, type Tunable } from './stations';
import { GENRES } from './genres';

describe('rolled arrangements', () => {
  it('land within 4 bars of the target, in 4, 8 or 16 bar sections, intro to outro', () => {
    for (let seed = 1; seed < 60; seed++) for (const target of [32, 64, 96, 128]) {
      const a = rollArrangement(seed, target);
      expect(Math.abs(totalBars(a) - target)).toBeLessThanOrEqual(4);
      for (const b of a) expect([4, 8, 16]).toContain(b.bars);
      expect(a[a.length - 1]!.kind).toBe('outro');
      if (target >= 64) { expect(a[0]!.kind).toBe('intro'); expect(a.filter((b) => b.kind === 'drop').length).toBeGreaterThanOrEqual(2); }
    }
  });
  it('number the repeats of each kind, so a second drop can vary', () => {
    const a = rollArrangement(7, 128);
    const drops = a.filter((b) => b.kind === 'drop').map((b) => b.variant);
    expect(drops).toEqual(drops.map((_, i) => i));
  });
  it('a full song at 172 BPM is about 3 minutes', () => {
    const bars = totalBars(rollArrangement(3, barsFor(180, 172)));
    expect(Math.abs((bars * 240) / 172 - 180)).toBeLessThan(10);
  });
});

describe('ozo factory', () => {
  const st = stationById('ozo-factory')!;
  it('is a generated station on the shared clock', () => {
    expect(st.type).toBe('generated');
    expect(st.kind).toBe('synced');
  });
  it('rolls a different song each slot, the same on every device', () => {
    const a = sparkSong(st.seed!, 5), b = sparkSong(st.seed!, 5), c = sparkSong(st.seed!, 6);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.title === c.title && a.sections.length === c.sections.length).toBe(false);
    expect(a.home.id).not.toBe(a.partner.id);
    for (const s of a.sections) expect(Object.keys(s.stop.genres!).every((g) => GENRES.some((x) => x.id === g))).toBe(true);
  });
  it('every song fills SONG_SECONDS exactly, intro to outro', () => {
    const sc = stationSchedule('ozo-factory')!;
    expect(sc.loop).toBe(SONG_SECONDS);
    for (let n = 0; n < 40; n++) {
      const slots = sc.roll!(n), last = slots[slots.length - 1]!;
      expect(Math.abs(last.start + last.dur - SONG_SECONDS)).toBeLessThan(1e-6);
      expect(slots[slots.length - 1]!.stop.energy).toBeLessThan(0.5);
    }
  });
  it('moves on to the next song after the outro', () => {
    const sc = stationSchedule('ozo-factory')!;
    const end = EPOCH + 10 * SONG_SECONDS * 1000;
    const before = positionAt(sc, end - 2000), after = positionAt(sc, end + 2000);
    expect(before.loop).toBe(9); expect(after.loop).toBe(10);
    expect(before.next.start).toBe(0);
    expect(after.slot.i).toBe(0);
  });
  it('reseeds only at a new song, and sets the density from each section', () => {
    const calls: string[] = [];
    const radio: Tunable = { playing: true, reseed: () => calls.push('reseed'), setTravelTarget: () => {}, setAtmos: () => {}, setMeld: () => {}, setVoxBoost: () => {}, setDensity: (b) => calls.push(`density ${b.toFixed(2)}`) };
    let now = EPOCH + 3 * SONG_SECONDS * 1000 + 1000;
    const d = new StationDriver(radio, stationSchedule('ozo-factory')!, () => now);
    d.tune();
    expect(calls.filter((c) => c === 'reseed').length).toBe(1);
    const slots = stationSchedule('ozo-factory')!.roll!(3);
    now = EPOCH + 3 * SONG_SECONDS * 1000 + slots[1]!.start * 1000 + 500; d.tick();
    expect(calls.filter((c) => c === 'reseed').length).toBe(1);
    now = EPOCH + 4 * SONG_SECONDS * 1000 + 500; d.tick();
    expect(calls.filter((c) => c === 'reseed').length).toBe(2);
    expect(calls.some((c) => c.startsWith('density'))).toBe(true);
  });
});
