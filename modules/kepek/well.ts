// kepek's well: the physics and the notes, pure TypeScript (no DOM, no Web Audio), so the page, the Playground node,
// MIDI export and the tests all run the same maths. Times are in beats; seconds come from the caller's clock.
//
// The picture is a science-museum coin funnel seen from above. Rings are bands of radius, rim (1) to centre (0).
// Spokes on a ring are gates ("frets"): a coin crossing one fires a note. A coin starts at a radius with a speed
// (laps per bar at that radius), drifts inward at its fall rate (heavier coins fall slower), and spins faster as it
// falls, Kepler-ish: angular speed w(r) = w0 * (r0 / r)^k, k = 1.5 * kepler. So a coin crossing evenly spaced gates
// makes its own accelerando, then a roll, and the rate cap turns the last stretch into a steady roll or a drone.
//
// Closed form, no stepping: with r(t) = r0 - v t, the angle travelled is
//     theta(t) = theta0 + (w0 r0 / v) * F(r / r0),   F(u) = (1 - u^(1-k)) / (1 - k)   (k != 1),   F(u) = -ln u (k = 1)
// and it inverts exactly, so every gate crossing has an exact time (no drift, no rounding that piles up), and the same
// seed and settings always give the same notes, however the scheduler slices its windows.

export interface Meter {
  /** Beats in the bar, e.g. 7 for 7/8. */
  num: number;
  /** Note value of one beat: 4, 8 or 16. */
  den: number;
}

export interface Ring {
  /** Outer edge of the band, 0..1 (1 is the rim). A ring spans from the next ring's edge (or the hole) to here. */
  outer: number;
  /** Evenly spaced gates round the ring (the subdivision), 1..32. Ignored when `angles` is set. */
  gates: number;
  /** Drawn gates: angles in turns, 0..1. */
  angles?: number[];
  /** Turns the gates round by this much (0..1). */
  offset?: number;
  /** Locked time: the ring's bar, and how many bars one lap takes. */
  meter: Meter;
  lapBars: number;
  /** Locked time: grid slots per lap (default: the gate count). */
  grid?: number;
  /** Pitch when notes come from the ring. */
  note: number;
  /** Pitch per gate when notes come from the gate (cycled). */
  notes?: number[];
  /** Chance that a gate fires, 0..1 (seeded, so the same every time). Default 1. */
  chance?: number;
  /** Speed of the ring's lap in locked time, 1/4x to 4x (a lap takes lapBars / speed bars). Default 1. */
  speed?: number;
  /** Rules on single gates (step components), by gate index. */
  rules?: Record<number, GateRule>;
  /** A motion ring: its gates send visual events (scene, colour, shape, intensity) instead of notes. */
  motion?: MotionKind;
}

/** Step components: small rules on one gate. */
export interface GateRule {
  /** Chance this gate fires, 0..1 (seeded). */
  chance?: number;
  /** Hits per crossing, 1..4, spread over the gap to the next gate. */
  ratchet?: number;
  /** Plays on laps where (lap - offset) is a multiple of n (lap 1 is the coin's first lap). */
  every?: { n: number; offset?: number };
  /** Repeats at the roll rate until the next gate. */
  pulse?: boolean;
  /** After it fires, the coin jumps so the next gate it meets is this one. */
  jump?: number;
  /** A random note in the well's scale (seeded). */
  random?: boolean;
  /** Plays on the coin's first lap only, then stays quiet. */
  firstOnly?: boolean;
  /** Parameter locks: engine param id -> value, held for this note. */
  locks?: Record<string, number>;
}

export type MotionKind = 'scene' | 'colour' | 'shape' | 'intensity';

export type PitchFrom = 'ring' | 'gate' | 'scale' | 'coin';
export type CentreRule = 'vanish' | 'loop' | 'wormhole' | 'merge';
export type TimeMode = 'gravity' | 'locked' | 'morph';
export type CapMode = 'roll' | 'drone';

export interface WellSettings {
  rings: Ring[];
  /** Radius of the hole at the centre (the wormhole's mouth), 0.02..0.3. */
  hole: number;
  /** How much a falling coin speeds up: 0 keeps its speed, 1 is Kepler's r^-1.5. */
  kepler: number;
  pitchFrom: PitchFrom;
  /** For pitch from the scale: root (MIDI) and scale id (SCALES). Depth climbs the scale. */
  root: number;
  scale: string;
  centre: CentreRule;
  /** Note length as a share of the gap to the next gate, 0.05..1. */
  gate: number;
  /** Most notes a coin may fire per beat; past it a coin rolls at this rate or holds a drone. */
  maxRate: number;
  capMode: CapMode;
  /** Every coin in this well plays here instead of its own engine (a wormhole relay hands notes to another engine). */
  target?: string;
}

export interface Coin {
  id: string;
  /** Where it plays: an instruments registry id, 'slices' (tumut's break) or a named target. */
  target: string;
  /** Starting radius, 0..1. */
  r: number;
  /** Starting angle, turns. */
  theta: number;
  /** Laps per bar (4 beats) at the starting radius. */
  speed: number;
  /** 0.25..4: heavier is louder and falls slower. */
  mass: number;
  /** Inward drift, radius per bar, before mass (0 = a stable orbit). */
  fall: number;
  /** The coin's own notes (pitch from the coin), cycled. */
  notes?: number[];
  transpose?: number;
  /** Which well it starts in. */
  well?: number;
  /** Where it goes at the centre, if not the well's rule. */
  centre?: CentreRule;
  /** Delay before it drops in, beats. */
  delay?: number;
  /** A motion coin: every gate it crosses sends a visual event of this kind instead of a note (a motion lane). */
  motion?: MotionKind;
}

export interface KepekState {
  version: 1;
  bpm: number;
  seed: number;
  time: TimeMode;
  /** Gravity (0) to locked (1), used when time is 'morph'. */
  morph: number;
  wells: WellSettings[];
  coins: Coin[];
  /** A song: sections played in order, each a whole state (a preset by name, or inline) for some bars, then round. */
  chain?: ChainSection[];
}

export interface ChainSection { bars: number; preset?: string; state?: Omit<KepekState, 'chain'> }

/** One note out of the well. Beats. */
export interface WellNote {
  beat: number;
  dur: number;
  note: number;
  velocity: number;
  target: string;
  coin: string;
  well: number;
  ring: number;
  /** Gate index in the ring, -1 for fills and drones. */
  gate: number;
  kind: 'gate' | 'roll' | 'drone' | 'fill' | 'merge' | 'ratchet' | 'pulse' | 'motion';
  /** Parameter locks for this note. */
  locks?: Record<string, number>;
  /** Motion events: what to change and by how much (0..1). */
  motion?: { kind: MotionKind; value: number };
}

export interface WellTrace {
  beat: number;
  kind: 'centre' | 'vanish' | 'loop' | 'wormhole' | 'park' | 'merge' | 'drop';
  coin: string;
  well: number;
  to?: number;
}

export const BEATS_PER_BAR = 4;
/** Motion events go here, not to an engine. */
export const MOTION_TARGET = '@motion';
export const MAX_RINGS = 8;
export const MAX_GATES = 64;
const EPS = 1e-9;

export const clamp = (v: number, lo: number, hi: number): number => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

// ---- seeded randomness (order-free: the value for the same inputs is always the same) ------------------------------

export function hash32(...parts: number[]): number {
  let h = 0x9e3779b9;
  for (const p of parts) {
    let k = Math.imul(Math.floor(p) | 0, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
}
export const unit = (...parts: number[]): number => hash32(...parts) / 4294967296;
export const strHash = (s: string): number => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h; };

// ---- scales -------------------------------------------------------------------------------------------------------

export const SCALES: Readonly<Record<string, readonly number[]>> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  'minor-pent': [0, 3, 5, 7, 10],
  'major-pent': [0, 2, 4, 7, 9],
  hirajoshi: [0, 2, 3, 7, 8],
  whole: [0, 2, 4, 6, 8, 10],
};
export const scaleNote = (root: number, scale: string, degree: number): number => {
  const s = SCALES[scale] ?? SCALES.minor!;
  const d = Math.floor(degree), oct = Math.floor(d / s.length), i = ((d % s.length) + s.length) % s.length;
  return clamp(root + oct * 12 + s[i]!, 0, 127);
};

// ---- meters, grids, polymeter -------------------------------------------------------------------------------------

/** Beats (quarter notes) in one lap of a ring in locked time. */
export const lapBeats = (ring: Pick<Ring, 'meter' | 'lapBars' | 'speed'>): number => (ring.meter.num * 4 * ring.lapBars) / ring.meter.den / clamp(ring.speed ?? 1, 0.25, 4);
/** Gates on a ring (drawn or even). */
export const gateCount = (ring: Ring): number => (ring.angles?.length ? ring.angles.length : clamp(Math.round(ring.gates), 1, MAX_GATES));
/** Locked time: beats between grid slots on a ring. */
export const gridStep = (ring: Ring): number => lapBeats(ring) / clamp(Math.round(ring.grid ?? gateCount(ring)), 1, 128);

/** Gate angles of a ring, sorted, in turns [0, 1). */
export function gateAngles(ring: Ring): number[] {
  const off = ring.offset ?? 0;
  const raw = ring.angles?.length ? ring.angles : Array.from({ length: gateCount(ring) }, (_, i) => i / gateCount(ring));
  return raw.map((a) => (((a + off) % 1) + 1) % 1).sort((a, b) => a - b);
}

const gcd = (a: number, b: number): number => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
const lcm = (a: number, b: number): number => (a && b ? Math.abs(a * b) / gcd(a, b) : 0);

/** A lap's length as an exact fraction of beats: [numerator, denominator]. */
export function lapFraction(ring: Pick<Ring, 'meter' | 'lapBars' | 'speed'>): [number, number] {
  // speed is a multiple of 1/4 between 1/4 and 4, so 4 * speed is a whole number
  const sp = Math.round(clamp(ring.speed ?? 1, 0.25, 4) * 4);
  const n = Math.round(ring.meter.num * 4 * ring.lapBars * 4), d = Math.round(ring.meter.den * sp);
  const g = gcd(n, d);
  return [n / g, d / g];
}

/** Polymeter cycle: beats until every lap lines up again (the least common multiple of the lap lengths). */
export function polymeterCycle(rings: readonly Pick<Ring, 'meter' | 'lapBars' | 'speed'>[]): number {
  if (!rings.length) return 0;
  let num = 0, den = 0;
  for (const r of rings) {
    const [n, d] = lapFraction(r);
    num = num ? lcm(num, n) : n;
    den = den ? gcd(den, d) : d;
  }
  return num / den;
}

export const meterLabel = (m: Meter): string => `${m.num}/${m.den}`;

/** "5:4" for a tuplet ring (gates against the bar's beats), "7/8" when the gates are the bar's own beats. */
export function ringLabel(ring: Ring): string {
  const g = gateCount(ring), beats = ring.meter.num * ring.lapBars;
  const sp = ring.speed && ring.speed !== 1 ? ` @${+ring.speed.toFixed(2)}x` : '';
  if (g === beats) return meterLabel(ring.meter) + (ring.lapBars > 1 ? ` ×${ring.lapBars}` : '') + sp;
  return `${g}:${beats} in ${meterLabel(ring.meter)}${ring.lapBars > 1 ? ` ×${ring.lapBars}` : ''}${sp}`;
}

// ---- one coin's flight (a segment of the closed form) -------------------------------------------------------------

/** A stretch of one coin's flight with constant settings: from beat b0 at radius r0 and angle th0. */
export interface Segment {
  coin: string;
  well: number;
  b0: number;
  r0: number;
  th0: number;
  /** Turns per beat at r0. */
  w0: number;
  /** Radius per beat (>= 0). */
  v: number;
  /** Exponent: w = w0 (r0/r)^k. */
  k: number;
  /** Beat it reaches the hole (Infinity for a stable orbit). */
  end: number;
  hole: number;
  /** Parked at the centre (merge): it stays in the hole and plays nothing. */
  parked?: boolean;
}

export function makeSegment(coin: string, well: number, b0: number, r0: number, th0: number, w0: number, v: number, k: number, hole: number): Segment {
  const r = Math.max(r0, hole + 1e-6);
  return { coin, well, b0, r0: r, th0, w0: Math.max(1e-6, w0), v: Math.max(0, v), k: Math.max(0, k), end: v > EPS ? b0 + (r - hole) / v : Infinity, hole };
}

/** Radius at beat b. */
export const radiusAt = (s: Segment, b: number): number => (s.parked ? s.hole * 0.6 : Math.max(s.hole, s.r0 - s.v * Math.max(0, b - s.b0)));

/** Turns travelled since b0 at beat b. */
function travelled(s: Segment, b: number): number {
  const t = Math.max(0, Math.min(b, s.end) - s.b0);
  if (s.v <= EPS || s.k <= EPS) return s.w0 * t;
  const u = Math.max(1e-9, (s.r0 - s.v * t) / s.r0);
  const c = (s.w0 * s.r0) / s.v;
  if (Math.abs(s.k - 1) < 1e-9) return -c * Math.log(u);
  return (c * (1 - u ** (1 - s.k))) / (1 - s.k);
}

/** Angle (turns, unwrapped) at beat b. */
export const angleAt = (s: Segment, b: number): number => (s.parked ? s.th0 + (b - s.b0) * 2 : s.th0 + travelled(s, b));

/** The beat at which the coin has travelled `turns` (inverse of travelled). Infinity if it never gets there. */
function beatAtTurns(s: Segment, turns: number): number {
  if (turns <= 0) return s.b0;
  let t: number;
  if (s.v <= EPS || s.k <= EPS) t = turns / s.w0;
  else {
    const F = (turns * s.v) / (s.w0 * s.r0);
    let u: number;
    if (Math.abs(s.k - 1) < 1e-9) u = Math.exp(-F);
    else {
      const base = 1 - (1 - s.k) * F;
      if (base <= 0) return Infinity;
      u = base ** (1 / (1 - s.k));
    }
    t = (s.r0 * (1 - u)) / s.v;
  }
  const b = s.b0 + t;
  return b > s.end ? Infinity : b;
}

/** Angular speed (turns per beat) at beat b. */
export const spinAt = (s: Segment, b: number): number => s.w0 * (s.r0 / Math.max(s.hole, radiusAt(s, b))) ** s.k;

// ---- the engine: every coin's flight, forward only ----------------------------------------------------------------

interface Flight {
  coin: Coin;
  seg: Segment;
  /** Earlier segments kept for drawing positions a little in the past. */
  past: Segment[];
  /** Physics emitted up to here (beats). */
  done: number;
  /** Last note's beat (rate cap), last grid slot (locked). */
  last: number;
  lastSlot: number;
  count: number;
  /** In a drone until this beat. */
  droneUntil: number;
  /** Merged coins play a chord (intervals) on several targets. */
  chord: number[];
  targets: string[];
  gone: boolean;
  laps: number;
  /** The lap it was dropped on (step components count laps from here, lap 1 first). */
  firstLap: number;
}

export interface WellOptions {
  /** Start beat. */
  at?: number;
}

/** Turns a state into notes, forward only. `advance(b)` gives every note starting before beat b (in order). */
export class Well {
  state: KepekState;
  private flights: Flight[] = [];
  private cursor: number;
  private start: number;
  private traces: WellTrace[] = [];
  private mergeSerial = 0;

  constructor(state: KepekState, o: WellOptions = {}) {
    this.state = normalise(state);
    this.start = this.cursor = o.at ?? 0;
    for (const c of this.state.coins) this.drop(c, this.start + (c.delay ?? 0));
  }

  /** Beat up to which notes have been made. */
  get made(): number { return this.cursor; }

  /** Put a coin in at beat b (a drop). */
  drop(coin: Coin, b = this.cursor): void {
    const c = { ...coin };
    const w = clamp(c.well ?? 0, 0, this.state.wells.length - 1);
    const seg = this.launch(c, w, b, c.r, c.theta);
    this.flights.push({ coin: c, seg, past: [], done: b, last: -Infinity, lastSlot: -Infinity, count: 0, droneUntil: -Infinity, chord: [0], targets: [c.target], gone: false, laps: 0, firstLap: Math.floor(seg.th0) });
    this.traces.push({ beat: b, kind: 'drop', coin: c.id, well: w });
  }

  /** Take a coin out. */
  remove(id: string): void { for (const f of this.flights) if (f.coin.id === id) f.gone = true; }

  /** Settings change from beat b on (rings, rules, time). Coins keep their place and speed. */
  update(state: KepekState, b = this.cursor): void {
    this.state = normalise(state);
    for (const f of this.flights) {
      if (f.gone) continue;
      const s = f.seg;
      if (s.parked) continue;
      const w = clamp(s.well, 0, this.state.wells.length - 1);
      const r = radiusAt(s, b), th = angleAt(s, b), spin = spinAt(s, b);
      const next = makeSegment(s.coin, w, b, r, th, spin, s.v, 1.5 * this.state.wells[w]!.kepler, this.state.wells[w]!.hole);
      f.past.push({ ...s, end: Math.min(s.end, b) });
      f.seg = next;
    }
  }

  private launch(c: Coin, w: number, b: number, r: number, th: number): Segment {
    const well = this.state.wells[w]!;
    let w0 = c.speed / BEATS_PER_BAR;
    const ring = ringAt(well, r);
    // Locked time: a whole number of laps per ring lap, so a stable orbit lands on the grid by itself.
    if (this.lockAmount() >= 1 && ring) {
      const lb = lapBeats(ring.ring);
      w0 = Math.max(1, Math.round(w0 * lb)) / lb;
    }
    const v = (c.fall / BEATS_PER_BAR) / clamp(c.mass, 0.25, 4);
    return makeSegment(c.id, w, b, r, th, w0, v, 1.5 * well.kepler, well.hole);
  }

  private lockAmount(): number { return this.state.time === 'locked' ? 1 : this.state.time === 'gravity' ? 0 : clamp(this.state.morph, 0, 1); }

  /** Every note starting before beat `until`, oldest first. */
  advance(until: number): WellNote[] {
    const out: WellNote[] = [];
    if (until <= this.cursor) return out;
    // Centre events (loop, wormhole, merge) change other coins, so take them in time order.
    for (;;) {
      let next: Flight | null = null;
      for (const f of this.flights) if (!f.gone && !f.seg.parked && f.seg.end < until && (!next || f.seg.end < next.seg.end)) next = f;
      if (!next) break;
      const at = next.seg.end;
      for (const f of this.flights) if (!f.gone) this.emit(f, at, out);
      this.centre(next, at, out);
    }
    for (const f of this.flights) if (!f.gone) this.emit(f, until, out);
    this.cursor = until;
    out.sort((a, b) => a.beat - b.beat || a.note - b.note);
    for (const f of this.flights) if (f.past.length > 4) f.past.splice(0, f.past.length - 4);
    return out;
  }

  /** Centre events since the last call (for the page: flashes, the readout). */
  takeTraces(): WellTrace[] { const t = this.traces; this.traces = []; return t; }

  /** Gate crossings of one coin from its `done` mark up to `until`. */
  private emit(f: Flight, until: number, out: WellNote[]): void {
    const s = f.seg;
    if (s.parked) { f.done = Math.max(f.done, until); return; }
    const to = Math.min(until, s.end);
    if (to <= f.done) return;
    const well = this.state.wells[s.well]!;
    const lock = this.lockAmount();
    const cap = 1 / clamp(well.maxRate, 0.25, 64);
    let from = Math.max(f.done, s.b0, f.droneUntil);
    // Walk ring by ring: each ring band is a stretch of time with its own gates.
    while (from < to - EPS) {
      const hit = ringAt(well, radiusAt(s, from + EPS));
      if (!hit) break;
      const leave = s.v > EPS ? Math.min(to, s.b0 + (s.r0 - hit.inner) / s.v) : to;
      const bandEnd = Math.max(leave, from + EPS);
      const jumped = this.crossings(f, hit.ring, hit.index, from, bandEnd, cap, lock, out);
      if (jumped !== null) { f.done = jumped; this.emit(f, until, out); return; }
      from = Math.max(bandEnd, f.droneUntil);
    }
    f.done = to;
  }

  /** Returns the beat of a jump (the coin moved: the caller carries on from there with the new segment), else null. */
  private crossings(f: Flight, ring: Ring, ri: number, a: number, b: number, cap: number, lock: number, out: WellNote[]): number | null {
    const s = f.seg, well = this.state.wells[s.well]!;
    const angles = gateAngles(ring);
    if (!angles.length) return null;
    const base = travelled(s, a), stop = travelled(s, b);
    let turns = base;
    const step = gridStep(ring);
    const seed = this.state.seed, ch = strHash(f.coin.id);
    for (let guard = 0; guard < 4096; guard++) {
      // Next gate at or past `turns` (in absolute angle).
      const abs = s.th0 + turns;
      const lap = Math.floor(abs), frac = abs - lap;
      let gi = angles.findIndex((g) => g >= frac - 1e-12);
      let target = gi < 0 ? lap + 1 + angles[0]! : lap + angles[gi]!;
      if (gi < 0) gi = 0;
      const need = target - s.th0;
      if (need >= stop - 1e-12) return null;
      const t = beatAtTurns(s, need);
      if (!Number.isFinite(t) || t >= b) return null;
      turns = need + 1e-9;
      const lapIndex = Math.floor(target);
      const gateIndex = gateIndexOf(ring, angles[gi]!);
      if ((ring.chance ?? 1) < 1 && unit(seed, ch, lapIndex, gateIndex, ri) >= (ring.chance ?? 1)) continue;
      const rule = ring.rules?.[gateIndex];
      const lapNo = lapIndex - f.firstLap + 1;
      if (rule) {
        if (rule.chance !== undefined && rule.chance < 1 && unit(seed, ch, lapIndex, gateIndex, ri, 77) >= rule.chance) continue;
        if (rule.firstOnly && lapNo > 1) continue;
        if (rule.every && rule.every.n > 1 && ((lapNo - (rule.every.offset ?? 0)) % rule.every.n + rule.every.n) % rule.every.n !== 0) continue;
      }
      // Where it lands: physics, the grid, or a blend.
      const slot = Math.round((t - this.start) / step);
      const snapped = this.start + slot * step;
      let beat = lock >= 1 ? snapped : lock <= 0 ? t : t + (snapped - t) * lock;
      if (lock >= 0.5 && slot <= f.lastSlot) continue; // that slot already rang
      const spin = spinAt(s, t);
      const gap = 1 / Math.max(1e-6, spin * angles.length);
      // Rate cap: past it, a roll at the cap rate, or one held drone into the centre.
      if (beat - f.last < cap - 1e-9) {
        if (well.capMode === 'drone' && gap < cap) {
          const until = Number.isFinite(s.end) ? s.end : t + 4;
          f.droneUntil = until;
          out.push(this.note(f, ring, ri, -1, Math.max(beat, f.last + cap), Math.max(cap, until - beat), 'drone', spin));
          f.last = until;
          return null;
        }
        // skip ahead to the next allowed time, so a fast coin never costs more than its cap
        const nextAllowed = f.last + cap;
        if (nextAllowed >= b) return null;
        turns = Math.max(turns, travelled(s, nextAllowed) - 1e-9);
        continue;
      }
      const dur = clamp((lock >= 1 ? step : gap) * well.gate, 0.02, 8);
      const kind = gap < cap * 1.5 ? 'roll' : 'gate';
      const n = this.note(f, ring, ri, gateIndex, beat, dur, kind, spin);
      if (rule?.random) n.note = clamp(scaleNote(well.root, well.scale, Math.floor(unit(seed, ch, lapIndex, gateIndex, 91) * 14)) + (f.coin.transpose ?? 0), 0, 127);
      if (rule?.locks) n.locks = { ...rule.locks };
      out.push(n);
      f.last = beat;
      if (lock >= 0.5) f.lastSlot = slot;
      f.laps = lapIndex;
      // Ratchet and pulse: extra hits inside the gap to the next gate (never past the cap's floor of 1/64 beat).
      const span = lock >= 1 ? step : gap;
      const hits = rule?.ratchet && rule.ratchet > 1 ? Math.min(4, Math.round(rule.ratchet)) : rule?.pulse ? Math.max(1, Math.min(16, Math.floor(span / cap))) : 1;
      if (hits > 1) {
        const every = Math.max(1 / 64, span / hits);
        for (let h = 1; h < hits; h++) out.push({ ...n, beat: beat + h * every, dur: every * well.gate, velocity: n.velocity * (rule?.pulse ? 0.8 : 0.9), kind: rule?.pulse ? 'pulse' : 'ratchet' });
        f.last = beat + (hits - 1) * every;
      }
      // Jump: move the coin so the next gate it meets is the rule's gate, as far ahead as the next gate would have been.
      if (rule?.jump !== undefined && gateCount(ring) > 1) {
        const to = gateAngles(ring)[clamp(Math.round(rule.jump), 0, angles.length - 1)]!;
        const ti = angles.indexOf(to);
        const nextGap = gi + 1 < angles.length ? angles[gi + 1]! - angles[gi]! : 1 + angles[0]! - angles[gi]!;
        const before = ti > 0 ? to - angles[ti - 1]! : to + 1 - angles[angles.length - 1]!;
        let th = Math.floor(target) + to - Math.min(nextGap, before) + 1e-7;
        while (th <= target) th += 1;
        while (th - 1 > target) th -= 1;
        f.past.push({ ...s, end: t });
        f.seg = { ...makeSegment(s.coin, s.well, t, radiusAt(s, t), th, spinAt(s, t), s.v, s.k, s.hole) };
        return t;
      }
    }
    return null;
  }

  private note(f: Flight, ring: Ring, ri: number, gate: number, beat: number, dur: number, kind: WellNote['kind'], spin: number): WellNote {
    const s = f.seg, well = this.state.wells[s.well]!;
    const c = f.coin;
    let pitch: number;
    switch (well.pitchFrom) {
      case 'gate': pitch = ring.notes?.length ? ring.notes[Math.max(0, gate) % ring.notes.length]! : ring.note; break;
      case 'scale': pitch = scaleNote(well.root, well.scale, Math.round((1 - radiusAt(s, beat)) * 10) + Math.max(0, gate) % 3); break;
      case 'coin': pitch = c.notes?.length ? c.notes[f.count % c.notes.length]! : ring.note; break;
      default: pitch = ring.note;
    }
    pitch = clamp(Math.round(pitch + (c.transpose ?? 0)), 0, 127);
    f.count++;
    const ratio = Math.max(1, spin / s.w0);
    const body = clamp(0.55 + 0.15 * Math.log2(clamp(c.mass, 0.25, 4)), 0.25, 0.9);
    let vel = body + (1 - body) * Math.min(1, Math.log2(ratio) / 4) * 0.85;
    if (gate === 0) vel += 0.06;
    if (kind === 'drone') vel = body * 0.8;
    const mk = c.motion ?? ring.motion;
    if (mk) {
      const count = gateCount(ring);
      return { beat, dur, note: pitch, velocity: clamp(vel, 0.05, 1), target: MOTION_TARGET, coin: c.id, well: s.well, ring: ri, gate, kind: 'motion', motion: { kind: mk, value: mk === 'intensity' ? clamp(vel, 0, 1) : count > 1 ? Math.max(0, gate) / (count - 1) : 0 } };
    }
    const target = well.target || f.targets[0]!;
    return { beat, dur, note: pitch, velocity: clamp(vel, 0.05, 1), target, coin: c.id, well: s.well, ring: ri, gate, kind };
  }

  /** What happens at the centre. */
  private centre(f: Flight, at: number, out: WellNote[]): void {
    const s = f.seg;
    const well = this.state.wells[s.well]!;
    const rule = f.coin.centre ?? well.centre;
    this.traces.push({ beat: at, kind: 'centre', coin: f.coin.id, well: s.well });
    f.past.push(s);
    f.droneUntil = -Infinity;
    const respawn = (w: number, th: number) => {
      f.seg = this.launch(f.coin, w, at, f.coin.r, th);
      f.done = at;
    };
    const lastRing = well.rings[well.rings.length - 1];
    if (rule === 'vanish') {
      // A fill on the way out: four rising notes, a sixteenth apart.
      const ring = lastRing ?? well.rings[0]!;
      for (let i = 0; i < 4; i++) {
        const n = this.note(f, ring, well.rings.length - 1, -1, at + i * 0.25, 0.2, 'fill', s.w0 * (1 + i));
        n.note = clamp(n.note + [0, 3, 7, 12][i]!, 0, 127);
        n.velocity = clamp(0.45 + i * 0.15, 0, 1);
        out.push(n);
      }
      f.gone = true;
      this.traces.push({ beat: at, kind: 'vanish', coin: f.coin.id, well: s.well });
      return;
    }
    if (rule === 'loop') { respawn(s.well, angleAt(s, at)); this.traces.push({ beat: at, kind: 'loop', coin: f.coin.id, well: s.well }); return; }
    if (rule === 'wormhole') {
      const to = this.state.wells.length > 1 ? (s.well + 1) % this.state.wells.length : s.well;
      respawn(to, angleAt(s, at) + 0.5);
      this.traces.push({ beat: at, kind: 'wormhole', coin: f.coin.id, well: s.well, to });
      return;
    }
    // merge: park in the hole until another coin arrives, then the two become one body playing a chord.
    const parked = this.flights.find((o) => o !== f && !o.gone && o.seg.parked && o.seg.well === s.well);
    if (!parked) {
      f.seg = { ...s, b0: at, th0: angleAt(s, at), end: Infinity, parked: true };
      f.done = at;
      this.traces.push({ beat: at, kind: 'park', coin: f.coin.id, well: s.well });
      return;
    }
    parked.gone = true;
    const a = parked.coin, b = f.coin;
    const pa = a.notes?.[0] ?? lastRing?.note ?? 60, pb = b.notes?.[0] ?? lastRing?.note ?? 60;
    let iv = ((pb - pa) % 12 + 12) % 12;
    if (iv === 0) iv = 7;
    const merged: Coin = {
      id: `${a.id}+${b.id}#${++this.mergeSerial}`, target: a.target, r: Math.max(a.r, b.r) * 0.8, theta: angleAt(s, at),
      speed: Math.min(a.speed, b.speed) * 0.75, mass: clamp(a.mass + b.mass, 0.25, 4), fall: Math.min(a.fall, b.fall) / 3,
      notes: a.notes, transpose: a.transpose, well: s.well, centre: 'loop',
    };
    f.coin = merged;
    f.chord = [0, iv, 12];
    f.targets = [...new Set([a.target, b.target])];
    f.seg = this.launch(merged, s.well, at, merged.r, merged.theta);
    f.done = at;
    this.traces.push({ beat: at, kind: 'merge', coin: merged.id, well: s.well });
  }

  /** Expand chords and melds: a merged coin's note plays its chord on every target. */
  static expand(notes: readonly WellNote[], well: Well): WellNote[] {
    const out: WellNote[] = [];
    for (const n of notes) {
      const f = well.flights.find((x) => x.coin.id === n.coin);
      if (!f || f.chord.length < 2 || n.kind === 'motion') { out.push(n); continue; }
      for (const t of f.targets) for (const iv of f.chord) out.push({ ...n, note: clamp(n.note + iv, 0, 127), target: t, kind: n.kind === 'gate' ? 'merge' : n.kind, velocity: n.velocity * (iv ? 0.8 : 1) });
    }
    return out;
  }

  /** Notes with chords expanded (what a target should hear). */
  take(until: number): WellNote[] { return Well.expand(this.advance(until), this); }

  /** Where every coin is at beat b (for drawing): radius, angle (turns), speed ratio, well. */
  positions(b: number): { id: string; target: string; r: number; theta: number; spin: number; well: number; parked: boolean; mass: number }[] {
    const out = [];
    for (const f of this.flights) {
      if (f.gone && !(f.past.length && f.past[f.past.length - 1]!.end > b)) continue;
      let s = f.seg;
      if (b < s.b0) s = [...f.past].reverse().find((p) => p.b0 <= b) ?? s;
      if (b < s.b0) continue;
      out.push({ id: f.coin.id, target: f.targets.join('+'), r: radiusAt(s, b), theta: angleAt(s, b), spin: spinAt(s, b) / s.w0, well: s.well, parked: !!s.parked, mass: f.coin.mass });
    }
    return out;
  }

  /** Live coins (ids). */
  coins(): string[] { return this.flights.filter((f) => !f.gone).map((f) => f.coin.id); }
}

/** The ring a radius falls in, with its inner edge. Null inside the hole or past the rim. */
export function ringAt(well: WellSettings, r: number): { ring: Ring; index: number; inner: number } | null {
  const rings = well.rings;
  for (let i = 0; i < rings.length; i++) {
    const inner = i + 1 < rings.length ? rings[i + 1]!.outer : well.hole;
    if (r <= rings[i]!.outer + 1e-12 && r > inner) return { ring: rings[i]!, index: i, inner };
  }
  return null;
}

function gateIndexOf(ring: Ring, angle: number): number {
  const angles = gateAngles(ring);
  const i = angles.findIndex((a) => Math.abs(a - angle) < 1e-12);
  return Math.max(0, i);
}

/** Fill in defaults and clamp a state (also reads older or hand-written JSON). */
export function normalise(s: KepekState): KepekState {
  const wells = (s.wells?.length ? s.wells : [defaultWell()]).slice(0, 4).map((w) => {
    const rings = (w.rings?.length ? w.rings : defaultWell().rings).slice(0, MAX_RINGS)
      .map((r) => ({ ...r, ...(r.speed !== undefined ? { speed: clamp(Math.round(r.speed * 4) / 4, 0.25, 4) } : {}), outer: clamp(r.outer, 0.05, 1), gates: clamp(Math.round(r.gates || 1), 1, MAX_GATES), lapBars: clamp(r.lapBars || 1, 0.25, 16), meter: { num: clamp(Math.round(r.meter?.num || 4), 1, 32), den: [2, 4, 8, 16].includes(r.meter?.den) ? r.meter.den : 4 } }))
      .sort((a, b) => b.outer - a.outer);
    return { ...defaultWell(), ...w, rings, hole: clamp(w.hole ?? 0.08, 0.02, 0.3), kepler: clamp(w.kepler ?? 1, 0, 1), gate: clamp(w.gate ?? 0.5, 0.05, 1), maxRate: clamp(w.maxRate ?? 8, 0.25, 64) };
  });
  return {
    version: 1, bpm: clamp(s.bpm ?? 120, 20, 400), seed: Math.floor(s.seed ?? 1), time: s.time ?? 'gravity', morph: clamp(s.morph ?? 0.5, 0, 1), wells,
    ...(s.chain?.length ? { chain: s.chain } : {}),
    coins: (s.coins ?? []).map((c) => ({ ...c, r: clamp(c.r, 0.05, 1), mass: clamp(c.mass ?? 1, 0.25, 4), speed: clamp(c.speed ?? 1, 0.01, 64), fall: clamp(c.fall ?? 0, 0, 4), theta: c.theta ?? 0 })),
  };
}

export function defaultWell(): WellSettings {
  return {
    rings: [
      { outer: 1, gates: 4, meter: { num: 4, den: 4 }, lapBars: 1, note: 48 },
      { outer: 0.72, gates: 5, meter: { num: 4, den: 4 }, lapBars: 1, note: 55 },
      { outer: 0.48, gates: 7, meter: { num: 7, den: 8 }, lapBars: 1, note: 60 },
      { outer: 0.28, gates: 11, meter: { num: 11, den: 16 }, lapBars: 1, note: 67 },
    ],
    hole: 0.08, kepler: 1, pitchFrom: 'ring', root: 57, scale: 'minor', centre: 'loop', gate: 0.5, maxRate: 8, capMode: 'roll',
  };
}

/** Render a state offline: every note in the first `beats` beats (MIDI export, tests, Keep's rebuild). */
export function render(state: KepekState, beats: number): WellNote[] {
  const w = new Well(state);
  return w.take(beats);
}

/** The readout: each ring with coins on it, and the polymeter cycle. */
export function readout(state: KepekState, coinsAt: readonly { r: number; well: number }[]): { rings: string[]; cycle: number; text: string } {
  const st = normalise(state);
  const used: Ring[] = [];
  for (const c of coinsAt) {
    const w = st.wells[c.well];
    const hit = w ? ringAt(w, c.r) : null;
    if (hit && !used.includes(hit.ring)) used.push(hit.ring);
  }
  const rings = used.map(ringLabel);
  const cycle = polymeterCycle(used);
  const bars = cycle / 4;
  const mode = st.time === 'gravity' ? 'gravity time' : st.time === 'locked' ? 'locked' : `morph ${Math.round(st.morph * 100)}%`;
  const text = !rings.length ? `empty well · ${mode}` : `${rings.join(' · ')}${used.length > 1 ? ` · cycle ${+cycle.toFixed(3)} beats${Number.isInteger(bars) ? ` (${bars} bars of 4/4)` : ''}` : ''} · ${mode}`;
  return { rings, cycle, text };
}
