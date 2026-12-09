// ozo fm stations: the synced clock (same time, same place), stop boundaries, wrap-around, no drift after hours, the
// seeds, the routes, the driver, the engine's reseed, and the broadcast stations' playlist reading.
import { describe, expect, it } from 'bun:test';
import { EPOCH, DEFAULT_STATION, STATIONS, StationDriver, nowLine, positionAt, routeOf, scheduleOf, stationById, stationSchedule, stopSeed, type Tunable } from './stations';
import { SHIPPED_PLAYLISTS, stopPoint } from './playlists';
import { blendAt } from './genres';
import { SHIPPED } from './moments';
import { FmRadio } from './engine';
import { airWords, playlistUrl, readPlaylist, staleAfter } from './live';

const H = 3600_000;

describe('stations', () => {
  it('has twenty-five stations: twenty-three synced on the shipped playlists, two live', () => {
    expect(STATIONS.map((s) => s.id)).toEqual(['garage-nights', 'deep-and-dubby', 'warp-field', 'hyper-bloom', 'amen-rinse', 'footwork-circle', 'slow-tide', 'dust-and-tape', 'sunday-house', 'night-shift', 'broken-glass', 'pixel-pop', 'low-pressure', 'neon-dusk', 'pulse-pit', 'retro-swing', 'square-wall', 'acid-blast', 'chip-parlour', 'byte-jungle', 'dembow-chip', 'vowel-dream', 'theta-hush', 'ozo-live', 'void-token']);
    expect(STATIONS.filter((s) => s.kind === 'synced').length).toBe(23);
    expect(new Set(STATIONS.map((s) => s.title)).size).toBe(25);
    expect(new Set(STATIONS.filter((s) => s.seed !== undefined).map((s) => s.seed)).size).toBe(23);
    for (const s of STATIONS.filter((x) => x.kind === 'synced')) {
      expect(SHIPPED_PLAYLISTS.some((p) => p.id === s.playlist)).toBe(true);
      expect(Number.isInteger(s.seed)).toBe(true);
    }
    for (const s of STATIONS.filter((x) => x.kind === 'live')) expect(stationById(s.nearest!)?.kind).toBe('synced');
    expect(stationById(DEFAULT_STATION)?.kind).toBe('synced');
    // The built page never names his music project (check-dist): only the id keeps the Parcel's address.
  });
  it('reads routes', () => {
    expect(routeOf('/')).toEqual({ kind: 'home' });
    expect(routeOf('/s/deep-and-dubby')).toEqual({ kind: 'synced', id: 'deep-and-dubby' });
    expect(routeOf('/s/deep-and-dubby/')).toEqual({ kind: 'synced', id: 'deep-and-dubby' });
    expect(routeOf('/live/ozo-live')).toEqual({ kind: 'live', id: 'ozo-live' });
    expect(routeOf('/s/')).toEqual({ kind: 'home' });
    expect(routeOf('/s/../x')).toEqual({ kind: 'home' });
    expect(routeOf('/s/Bad_Id')).toEqual({ kind: 'home' });
    expect(routeOf('/wander')).toEqual({ kind: 'wander' });
    expect(routeOf('/wander/')).toEqual({ kind: 'wander' });
    // Old links to the player keep working: / with a playlist or a moment is the player.
    expect(routeOf('/', '?playlist=warp-field')).toEqual({ kind: 'wander' });
    expect(routeOf('/', '?moment=abc')).toEqual({ kind: 'wander' });
    expect(routeOf('/', '?tier=lite')).toEqual({ kind: 'home' });
  });
});

describe('synced clock', () => {
  const s = stationSchedule('deep-and-dubby')!;
  it('every stop lasts its bars at its tempo, and the loop is their sum', () => {
    expect(s.slots.length).toBe(4);
    for (const x of s.slots) { expect(x.tempo).toBeGreaterThan(50); expect(x.dur).toBeCloseTo(x.bars * 240 / x.tempo, 6); }
    expect(s.loop).toBeCloseTo(s.slots.reduce((n, x) => n + x.dur, 0), 6);
    expect(s.slots[1]!.start).toBeCloseTo(s.slots[0]!.dur, 6);
  });
  it('the same time gives the same position (two listeners, two schedules)', () => {
    const t = EPOCH + 5 * H + 12_345;
    const a = positionAt(stationSchedule('deep-and-dubby')!, t), b = positionAt(stationSchedule('deep-and-dubby')!, t);
    expect({ ...a, slot: a.slot.i, next: a.next.i }).toEqual({ ...b, slot: b.slot.i, next: b.next.i });
  });
  it('starts at stop 1, bar 1 at the epoch', () => {
    const p = positionAt(s, EPOCH);
    expect([p.loop, p.slot.i, p.bar, p.phrase, p.progress]).toEqual([0, 0, 1, 0, 0]);
  });
  it('crosses a stop boundary exactly', () => {
    const b = EPOCH + s.slots[1]!.start * 1000;
    const before = positionAt(s, b - 5), after = positionAt(s, b + 5);
    expect(before.slot.i).toBe(0);
    expect(before.bar).toBe(s.slots[0]!.bars);
    expect(before.barsLeft).toBe(0);
    expect(after.slot.i).toBe(1);
    expect(after.bar).toBe(1);
    expect(before.next.i).toBe(1);
  });
  it('wraps from the last stop to the first, a loop later', () => {
    const end = EPOCH + s.loop * 1000;
    const last = positionAt(s, end - 5), first = positionAt(s, end + 5);
    expect(last.slot.i).toBe(s.slots.length - 1);
    expect(last.next.i).toBe(0);
    expect(last.loop).toBe(0);
    expect(first.slot.i).toBe(0);
    expect(first.loop).toBe(1);
    expect(first.bar).toBe(1);
  });
  it('has no drift after hours: a position many loops on equals the position computed fresh', () => {
    const off = 61_234;
    const p0 = positionAt(s, EPOCH + off);
    for (const loops of [1, 7, 100, 10_000]) {
      const p = positionAt(s, EPOCH + loops * s.loop * 1000 + off);
      expect(p.loop).toBe(loops);
      expect(p.slot.i).toBe(p0.slot.i);
      expect(p.bar).toBe(p0.bar);
      expect(p.inLoop).toBeCloseTo(p0.inLoop, 2);
    }
  });
  it('before the epoch still lands on a real stop (negative loops wrap)', () => {
    const p = positionAt(s, EPOCH - 1000);
    expect(p.loop).toBe(-1);
    expect(p.slot.i).toBe(s.slots.length - 1);
    expect(p.inLoop).toBeGreaterThan(0);
  });
  it('bars, phrases and progress stay in range all round the loop', () => {
    for (let k = 0; k < 500; k++) {
      const p = positionAt(s, EPOCH + (k * s.loop * 1000) / 500 + k);
      expect(p.bar).toBeGreaterThanOrEqual(1);
      expect(p.bar).toBeLessThanOrEqual(p.slot.bars);
      expect(p.phrase).toBe(Math.floor((p.bar - 1) / 2));
      expect(p.progress).toBeGreaterThanOrEqual(0);
      expect(p.progress).toBeLessThan(1);
      expect(p.toNext).toBeGreaterThan(0);
    }
  });
  it('every synced station has a schedule with words for each stop', () => {
    for (const st of STATIONS.filter((x) => x.kind === 'synced')) {
      const sc = stationSchedule(st.id)!;
      expect(sc.loop).toBeGreaterThan(60);
      for (const x of sc.slots) expect(x.label.length).toBeGreaterThan(2);
    }
    expect(stationSchedule('ozo-live')).toBeNull();
    expect(stationSchedule('nope')).toBeNull();
  });
  it('the now-playing line names the stop, the bar and what comes next', () => {
    const p = positionAt(s, EPOCH + 10_000);
    expect(nowLine(p)).toMatch(/^.+ · bar \d+ of \d+ · next: .+ in \d+:\d\d$/);
  });
  it('a schedule from any playlist works, at any tempo', () => {
    const sc = scheduleOf({ v: 1, id: 'x', title: 'X', stops: [{ zone: { x: 0.1, y: 0.1 }, bars: 8 }, { zone: { x: 0.9, y: 0.9 }, bars: 16 }] }, 1);
    expect(sc.slots[0]!.tempo).not.toBe(sc.slots[1]!.tempo);
    expect(positionAt(sc, EPOCH + sc.slots[1]!.start * 1000 + 1).slot.i).toBe(1);
  });
});

describe('seeds', () => {
  it('a stop seed is fixed, and differs by station, loop and stop', () => {
    expect(stopSeed(7, 3, 2)).toBe(stopSeed(7, 3, 2));
    const all = new Set<number>();
    for (const seed of [1, 2]) for (let l = 0; l < 20; l++) for (let i = 0; i < 6; i++) all.add(stopSeed(seed, l, i));
    expect(all.size).toBe(240);
    for (const v of all) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(2 ** 32); }
  });
});

describe('station driver', () => {
  const fake = () => {
    const calls: string[] = [];
    const r: Tunable = {
      playing: false,
      reseed: (seed, at, skip) => calls.push(`reseed ${seed} ${at.x.toFixed(3)} ${skip}`),
      setTravelTarget: (x) => calls.push(`steer ${x === null ? 'off' : x.toFixed(3)}`),
      setAtmos: (l) => calls.push(`atmos ${l}`), setMeld: () => {}, setVoxBoost: () => {},
    };
    return { r, calls };
  };
  const s = stationSchedule('deep-and-dubby')!;
  it('joins mid-stop with the stop seed and the phrases already played skipped', () => {
    const { r, calls } = fake();
    const t = EPOCH + (3 * s.loop + s.slots[1]!.start + 20.5 * s.slots[1]!.bar) * 1000;
    const d = new StationDriver(r, s, () => t);
    const p = d.tune();
    expect(p.slot.i).toBe(1);
    expect(p.bar).toBe(21);
    const last = calls.at(-1)!;
    expect(last).toBe(`reseed ${stopSeed(s.seed, p.loop, 1)} ${last.split(' ')[2]} 10`);
  });
  it('two listeners at the same time make the same calls', () => {
    const t = EPOCH + 9 * H + 777;
    const a = fake(), b = fake();
    new StationDriver(a.r, s, () => t).tune();
    new StationDriver(b.r, s, () => t).tune();
    expect(a.calls).toEqual(b.calls);
  });
  it('moves on at the boundary (from its first phrase), and only then', () => {
    const { r, calls } = fake();
    let t = EPOCH + (s.slots[2]!.start - 3) * 1000;
    const d = new StationDriver(r, s, () => t);
    d.tune();
    const n = calls.length;
    t += 1000; d.tick();
    expect(calls.length).toBe(n);
    t += 3000; d.tick();
    expect(calls.length).toBeGreaterThan(n);
    expect(calls.at(-1)).toMatch(new RegExp(`^reseed ${stopSeed(s.seed, 0, 2)} .* 0$`));
  });
  it('the engine: two radios reseeded alike write the same phrases', () => {
    const a = new FmRadio(1), b = new FmRadio(999);
    a.reseed(4242, { x: 0.3, y: 0.4 }, 5); b.reseed(4242, { x: 0.3, y: 0.4 }, 5);
    expect(a.state().key).toBe(b.state().key);
    expect(a.keep().path).toEqual(b.keep().path);
    expect(a.keep().seed).toBe(4242);
    const c = new FmRadio(1); c.reseed(4242, { x: 0.3, y: 0.4 }, 6);
    expect(c.keep().path.length).toBe(a.keep().path.length + 1);
  });
});

describe('live stations', () => {
  const NOW = Date.parse('2026-12-07T04:00:00Z');
  const media = (pdt: string | null, n = 5, end = false) => ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:6', '#EXT-X-MEDIA-SEQUENCE:100',
    ...(pdt ? [`#EXT-X-PROGRAM-DATE-TIME:${pdt}`] : []), ...Array.from({ length: n }, (_, i) => [`#EXTINF:6.000,`, `seg${100 + i}.aac`]).flat(), ...(end ? ['#EXT-X-ENDLIST'] : [])].join('\n');
  it('a fresh live playlist is on air, its age from the program date-time', () => {
    const a = readPlaylist(media('2026-12-07T03:59:20Z'), NOW);
    expect(a.state).toBe('on-air');
    expect(a.segments).toBe(5);
    expect(a.age).toBeCloseTo(10, 3);
  });
  it("reads ffmpeg's offsets without a colon (-0500)", () => {
    expect(readPlaylist(media('2026-12-06T22:59:20.000-0500'), NOW).age).toBeCloseTo(10, 3);
  });
  it('an old one is stale; an ended, missing or broken one is off air too', () => {
    expect(readPlaylist(media('2026-12-07T03:50:00Z'), NOW).state).toBe('stale');
    expect(readPlaylist(media('2026-12-07T03:59:20Z', 5, true), NOW).state).toBe('ended');
    expect(readPlaylist(null, NOW).state).toBe('missing');
    expect(readPlaylist('<html>gate</html>', NOW).state).toBe('invalid');
    expect(readPlaylist('#EXTM3U\n#EXT-X-TARGETDURATION:6\n', NOW).state).toBe('invalid');
  });
  it('without a date-time it goes by Last-Modified, and with neither it trusts the playlist', () => {
    expect(readPlaylist(media(null), NOW, NOW - 10_000).state).toBe('on-air');
    expect(readPlaylist(media(null), NOW, NOW - 600_000).state).toBe('stale');
    expect(readPlaylist(media(null), NOW, null)).toMatchObject({ state: 'on-air', age: null });
  });
  it('follows a master playlist to its first variant', () => {
    expect(readPlaylist('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2"\naudio/index.m3u8\n', NOW).variant).toBe('audio/index.m3u8');
  });
  it('stale means three segments late, never under 30 s; words for every state', () => {
    expect(staleAfter(6)).toBe(30);
    expect(staleAfter(20)).toBe(60);
    for (const st of ['on-air', 'stale', 'ended', 'missing', 'invalid'] as const) expect(airWords({ state: st, age: 120, segments: 0, target: 6 }).length).toBeGreaterThan(5);
  });
  it('the playlist address is under the configured base', () => {
    expect(playlistUrl('ozo-live', '/hls')).toBe('/hls/ozo-live/index.m3u8');
    expect(playlistUrl('ozo-live', 'https://example.r2.dev/live/')).toBe('https://example.r2.dev/live/ozo-live/index.m3u8');
  });
});

describe('hls audio player (MSE, fMP4)', () => {
  const LIST = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:6', '#EXT-X-MEDIA-SEQUENCE:40', '#EXT-X-MAP:URI="init.mp4"',
    ...[0, 1, 2, 3, 4].flatMap((i) => ['#EXTINF:6.000,', `seg${40 + i}.m4s`])].join('\n');
  it('reads a media playlist with its init segment, sequence numbers and absolute addresses', async () => {
    const { parseMedia } = await import('./hlsAudio');
    const l = parseMedia(LIST, 'https://x.test/hls/ozo-live/index.m3u8');
    expect(l.target).toBe(6);
    expect(l.map).toBe('https://x.test/hls/ozo-live/init.mp4');
    expect(l.segs.map((s) => s.sn)).toEqual([40, 41, 42, 43, 44]);
    expect(l.segs[0]!.uri).toBe('https://x.test/hls/ozo-live/seg40.m4s');
    expect(l.segs[0]!.dur).toBe(6);
    expect(l.ended).toBe(false);
    expect(() => parseMedia('<html>', 'https://x.test/')).toThrow();
  });
  it('joins three segments from the live edge, and asks for AAC-LC in MP4', async () => {
    const { joinAt, mimeFor, parseMedia } = await import('./hlsAudio');
    const l = parseMedia(LIST, 'https://x.test/a/index.m3u8');
    expect(joinAt(l)).toBe(42);
    expect(joinAt({ ...l, segs: l.segs.slice(0, 2) })).toBe(40);
    expect(mimeFor()).toBe('audio/mp4; codecs="mp4a.40.2"');
  });
});

// The genres each new station may land on: its own corner of the map and close kin (7 Dec 2026: Deep and dubby's third
// stop had landed on breakbeat, phonk and guarachero; the new ones are checked so that never happens to them).
const CORNER: Record<string, string[]> = {
 "amen-rinse": [
  "jungle",
  "rolling-dnb",
  "liquid-dnb",
  "autonomic-minimal-dnb",
  "jump-up"
 ],
 "footwork-circle": [
  "footwork",
  "juke",
  "jungle",
  "hyperpop"
 ],
 "slow-tide": [
  "ambient-drone",
  "dub-reggae",
  "trip-hop",
  "synthwave-darksynth"
 ],
 "dust-and-tape": [
  "lo-fi-hip-hop",
  "beat-scene-wonky",
  "nu-jazz",
  "idm"
 ],
 "sunday-house": [
  "amapiano",
  "afro-house",
  "tech-house",
  "house-deep-house",
  "dub-techno",
  "broken-beat",
  "minimal-techno"
 ],
 "night-shift": [
  "minimal-techno",
  "techno",
  "acid-lines",
  "tech-house",
  "gqom"
 ],
 "broken-glass": [
  "glitch-hop",
  "broken-beat",
  "idm",
  "nu-jazz",
  "beat-scene-wonky",
  "house-deep-house",
  "chiptune-keygen-tracker"
 ],
 "pixel-pop": [
  "chiptune-keygen-tracker",
  "hyperpop",
  "footwork",
  "future-bass",
  "broken-beat",
  "house-deep-house"
 ],
 "low-pressure": [
  "deep-dubstep",
  "psybass",
  "dark-textural-halftime",
  "riddim",
  "uk-drill",
  "psytrance"
 ],
 "neon-dusk": [
  "synthwave-darksynth",
  "witch-house",
  "trip-hop"
 ],
 "pulse-pit": [
  "chip-metal",
  "chip-deathcore",
  "neurofunk"
 ],
 "retro-swing": [
  "swing-era",
  "big-band"
 ],
 "square-wall": [
  "chip-gabber",
  "chip-hardcore"
 ],
 "acid-blast": [
  "acid-blast",
  "acid-chug"
 ],
 "chip-parlour": [
  "chip-swing",
  "chip-jump"
 ],
 "byte-jungle": [
  "chip-amen",
  "chip-rinse"
 ],
 "dembow-chip": [
  "chip-dembow",
  "chip-baile"
 ],
 "vowel-dream": [
  "throat-break",
  "glass-clean"
 ],
 "theta-hush": [
  "hypno-theta",
  "hypno-drift"
 ]
};

describe('all eighteen stations', () => {
  const synced = STATIONS.filter((s) => s.kind === 'synced');
  it('every synced station has a position from the clock, the same on two schedules, at several times', () => {
    for (const st of synced) {
      const a = stationSchedule(st.id)!, b = stationSchedule(st.id)!;
      expect(a.slots.length).toBeGreaterThanOrEqual(3);
      expect(a.loop).toBeGreaterThan(120);
      for (const t of [EPOCH, EPOCH + 7 * H + 4321, EPOCH + 30 * 24 * H + 99, Date.UTC(2027, 5, 1, 12)]) {
        const p = positionAt(a, t), q = positionAt(b, t);
        expect([p.loop, p.slot.i, p.bar]).toEqual([q.loop, q.slot.i, q.bar]);
        expect(p.bar).toBeGreaterThanOrEqual(1);
        expect(p.bar).toBeLessThanOrEqual(p.slot.bars);
        expect(nowLine(p)).toMatch(/ · bar \d+ of \d+ · next: /);
      }
    }
  });
  it("each station's stops are distinct, and no two stations play the same stops", () => {
    const sigs = new Set<string>();
    for (const st of synced) {
      const sc = stationSchedule(st.id)!;
      expect(new Set(sc.slots.map((x) => x.label)).size).toBe(sc.slots.length);
      const sig = sc.slots.map((x) => x.label).join('|');
      expect(sigs.has(sig)).toBe(false);
      sigs.add(sig);
    }
  });
  it("the new stations' stops land only in their own corner of the genre map", () => {
    for (const [id, allowed] of Object.entries(CORNER)) {
      const sc = stationSchedule(id)!;
      expect(sc).not.toBeNull();
      for (const x of sc.slots) {
        const p = stopPoint(x.stop)!;
        const stray = blendAt(p).weights.filter((w) => w.w > 0.04 && !allowed.includes(w.genre.id)).map((w) => w.genre.id);
        expect(`${id} stop ${x.i + 1}: ${stray.join(', ')}`).toBe(`${id} stop ${x.i + 1}: `);
      }
    }
  });
  it('the ten new ones spread over the map: none starts where another synced station does', () => {
    const firsts = synced.map((st) => { const sc = stationSchedule(st.id)!; return stopPoint(sc.slots[0]!.stop, SHIPPED)!; });
    for (let i = 0; i < firsts.length; i++) for (let j = i + 1; j < firsts.length; j++) if (synced[j]!.id in CORNER) expect(Math.hypot(firsts[i]!.x - firsts[j]!.x, firsts[i]!.y - firsts[j]!.y)).toBeGreaterThan(0.02);
  });
});
