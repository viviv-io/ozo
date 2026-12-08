// The owner's commands on the output page: each event from chat (owner.ts) is applied once, by seq. Music moves go to
// Generate's voices layer through its station API (modules/generate/voices/api: genres, sections, tempo, key, chip,
// vovov), each landing on a bar line; without it, to what Generate has on its own (moods, energy, tempo and key on its
// flow engine). Visuals are drawn
// by overlay.ts from visuals(). Flashes (chaos, confetti, keygen) go through the flash cap: at most 3 a second.
import { FlashGate, GENRES_ON_AIR, spotlightLine, type OwnerCommand } from '../../../modules/broadcast/chat/owner';
import type { OwnerEvent } from '../../../modules/broadcast/chat/controller';
import type { Bursts, OwnerVisuals } from './overlay';

/** What the page's Generate offers. The voices layer adds the optional ones; until then they are absent. */
export interface GenLike {
  steer(d: Record<string, number>, seconds?: number): void;
  setMood?(id: string, seconds?: number): void;
  state?(): { bar: number; tempo: number };
  flow?: { patch?(p: Record<string, number>): void; setTonic?(note: number): void; setMode?(mode: 'minor' | 'major', approach?: 'ladder' | 'jump', glide?: number): void };
}
/** The voices layer's station API, as far as the station uses it. Every call answers { ok, say }. */
export interface Said { ok: boolean; say: string }
export interface VoicesApi {
  setGenre(name: string): Said;
  sing(word: string): Said;
  keygen(tune?: string, loops?: number): Said;
  chipMode(on: boolean, tune?: string, loops?: number): Said;
  setVoice(part: 'vocal', engine: 'vox', preset?: string): Said;
  drop(bars?: number): Said; build(bars?: number): Said; breakdown(bars?: number): Said;
  bpm(n: number): Said; key(name: string): Said; slowmo(bars?: number): Said; double(bars?: number): Said;
}
export interface FxHost {
  gen(): GenLike | null;
  /** The playing Generate's voices API (null: no Generate, or no voices layer). */
  api?(): VoicesApi | null;
  skip(): void;
  goLook(id: string): void;
  pulse(amount: number): void;
  bursts: Bursts;
  /** The Holo look controls, and the current look's parameters (for chaos). */
  look(): { hue: number; speed: number; intensity: number };
  setLook(l: Partial<{ hue: number; speed: number; intensity: number }>): void;
  params(): Record<string, number> | null;
  setParams(p: Record<string, number>): void;
  rewind(barSeconds: number): boolean;
  note(level: 'info' | 'warn', msg: string): void;
}

/** A genre move: the voices layer's setGenre (its genres land on the next bar, crossfaded), else Generate's mood plus an
 *  energy point, crossfaded over GENRE_FADE_S (never cut). */
export const GENRE_FADE_S = 8;
export function applyGenre(gen: GenLike, id: string, api: VoicesApi | null = null): 'voices' | 'mood' | null {
  const g = GENRES_ON_AIR.find((x) => x.id === id); if (!g) return null;
  if (g.voices && api && api.setGenre(id).ok) return 'voices';
  gen.setMood?.(g.mood, GENRE_FADE_S);
  if (g.energy !== null) gen.steer({ energy: g.energy }, GENRE_FADE_S);
  return 'mood';
}
/** The tempo for a glide: from `from` to `to` over `seconds`, eased, at time t since the start. */
export const glideTempo = (from: number, to: number, seconds: number, t: number) => { const k = Math.max(0, Math.min(1, t / seconds)); return from + (to - from) * (k * k * (3 - 2 * k)); };

const BAR = (tempo: number) => (4 * 60) / Math.max(40, tempo);

export class OwnerFx {
  private seen = 0;
  private gate = new FlashGate();
  private pendingGenre: string | null = null; private lastBar = -1;
  private tempo: { from: number; to: number; start: number; seconds: number; back?: { to: number; at: number } } | null = null;
  private chaos: { until: number; saved: Record<string, number> | null; look: { hue: number; speed: number; intensity: number }; next: number } | null = null;
  private blackoutAt: number | null = null;
  private spot: { name: string; line: string; at: number } | null = null;
  private keygenAt: number | null = null;
  private term: { lines: string[]; big: string; at: number } | null = null;
  private hyperAt: number | null = null;
  private genresAt: number | null = null;
  private spinAt: number | null = null;
  private build: { start: number; seconds: number } | null = null;
  breakdown = false;
  frozen = false;
  /** Owner commands that need the voices layer, logged once each while it isn't on the page. */
  private told = new Set<string>();
  constructor(private h: FxHost) {}

  /** New owner events since the last call (the controller keeps the last few; each seq applies once). */
  take(events: readonly OwnerEvent[], now = performance.now()) {
    if (!this.seen) { this.seen = events.at(-1)?.seq ?? 0; return; } // a page (re)load doesn't replay old commands
    for (const e of events) if (e.seq > this.seen) { this.seen = e.seq; this.apply(e.cmd, now); }
  }
  private later(what: string) { if (!this.told.has(what)) { this.told.add(what); this.h.note('info', `${what} needs Generate playing (its voices layer)`); } }
  /** The voices API's answer, into the station log (a refusal as a warning). */
  private said(r: Said) { this.h.note(r.ok ? 'info' : 'warn', r.say); return r.ok; }
  private tempoNow(gen: GenLike) { return gen.state?.().tempo ?? 145; }

  apply(c: OwnerCommand, now = performance.now()) {
    const gen = this.h.gen(), api = this.h.api?.() ?? null;
    switch (c.kind) {
      case 'genre':
        // the voices layer waits for the bar line itself; the mood fallback waits here (tick)
        if (api && GENRES_ON_AIR.find((g) => g.id === c.id)?.voices && this.said(api.setGenre(c.id))) { this.genre = c.id; break; }
        this.pendingGenre = c.id; this.lastBar = gen?.state?.().bar ?? -1; if (!gen?.state) this.flushGenre(); break;
      case 'queue': break; // the station plays it when the next Generate starts (onGenerateStart)
      case 'genres': this.genresAt = now; break;
      case 'skip': this.h.skip(); break;
      case 'look': this.h.goLook(c.id); break;
      case 'theme': break; // the overlay reads the theme from the chat effects
      case 'drop':
        this.breakdown = false; this.build = null;
        if (api) { if (this.said(api.drop())) this.h.pulse(1); }
        else if (gen) { gen.steer({ energy: 0.3, density: 0.2 }, 1.5); setTimeout(() => { gen.steer({ energy: 0.92, density: 0.8, tension: 0.6, brightness: 0.7 }, 0.4); this.h.pulse(1); }, BAR(this.tempoNow(gen)) * 1000); }
        else this.later('!drop');
        break;
      case 'build':
        if (api) this.said(api.build());
        else if (gen) { const s = BAR(this.tempoNow(gen)) * 8; this.build = { start: now, seconds: s }; gen.steer({ brightness: 0.9, density: 0.85, tension: 0.8 }, s); setTimeout(() => { gen.steer({ brightness: 0.5, density: 0.5, tension: 0.5 }, 2); this.build = null; }, s * 1000); }
        else this.later('!build');
        break;
      case 'breakdown':
        this.breakdown = true;
        if (api) this.said(api.breakdown());
        else if (gen) gen.steer({ energy: 0.08, density: 0.12, space: 0.85, brightness: 0.4 }, 6);
        else this.later('!breakdown');
        break;
      case 'bpm':
        if (api) this.said(api.bpm(c.bpm));
        else if (gen?.flow?.patch) { const from = this.tempoNow(gen); this.tempo = { from, to: c.bpm, start: now, seconds: BAR(from) * 4 }; }
        else this.later('!bpm');
        break;
      case 'slowmo': case 'double':
        if (api) this.said(c.kind === 'slowmo' ? api.slowmo() : api.double());
        else if (gen?.flow?.patch) { const from = this.tempoNow(gen), to = c.kind === 'slowmo' ? from / 2 : Math.min(240, from * 2), bar = BAR(from); this.tempo = { from, to, start: now, seconds: 0.25, back: { to: from, at: now + bar * 8 * 1000 } }; }
        else this.later(`!${c.kind}`);
        break;
      case 'key':
        if (api) this.said(api.key(c.label));
        else if (gen?.flow) { gen.flow.setTonic?.(c.tonic); gen.flow.setMode?.(c.mode, 'ladder', 16); }
        else this.later('!key');
        break;
      case 'rewind': { const bar = BAR(gen ? this.tempoNow(gen) : 145); if (this.h.rewind(bar)) this.spinAt = now; else this.h.note('warn', 'rewind: the tape effect is not running'); break; }
      case 'chip': if (api) this.said(api.chipMode(true)); else this.later('!chip'); break;
      case 'keygen':
        if (this.gate.take(now)) this.keygenAt = now;
        if (api) this.said(api.keygen()); else this.later('!keygen music');
        break;
      case 'vox': if (api) this.said(api.setVoice('vocal', 'vox', c.style ?? undefined)); else this.later('!vox'); break;
      case 'sing': if (api) this.said(api.sing(c.word)); else this.later('!sing'); break;
      case 'hyperspace': this.hyperAt = now; this.h.pulse(0.8); break;
      case 'freeze': this.frozen = true; break;
      case 'unfreeze': this.frozen = false; break;
      case 'chaos': this.chaos ??= { until: 0, saved: this.h.params() ? { ...this.h.params()! } : null, look: this.h.look(), next: 0 }; this.chaos.until = now + c.seconds * 1000; break;
      case 'rain': this.h.bursts.rain(c.emoji, 10, now); break;
      case 'confetti': if (this.gate.take(now)) this.h.bursts.confetti(); break;
      case 'card': if (this.gate.take(now)) this.term = { lines: c.lines, big: c.big, at: now }; break;
      case 'spotlight': this.spot = { name: c.name, line: spotlightLine(c.name), at: now }; break;
      case 'blackout': this.blackoutAt = now; break;
      case 'lock': case 'unlock': case 'poll': case 'marker': case 'help': break;
    }
  }
  private flushGenre() { const gen = this.h.gen(), id = this.pendingGenre; this.pendingGenre = null; if (gen && id) { applyGenre(gen, id, this.h.api?.() ?? null); this.genre = id; } }
  /** The owner's last genre (a new Generate keeps it unless a genre was queued). */
  genre: string | null = null;
  /** A new Generate started: a queued genre, else the last genre, applies from its first bar. */
  onGenerateStart(gen: GenLike, queued: string | null, api: VoicesApi | null = null) { const id = queued ?? this.genre; if (id) { applyGenre(gen, id, api); this.genre = id; } }

  /** Once a frame: tempo glides, the genre on the next bar, chaos steps; returns what the overlay draws. */
  tick(now = performance.now()): OwnerVisuals {
    const gen = this.h.gen();
    if (this.pendingGenre) { const bar = gen?.state?.().bar ?? -1; if (bar !== this.lastBar) this.flushGenre(); }
    if (this.tempo && gen?.flow?.patch) {
      const t = this.tempo, s = (now - t.start) / 1000;
      gen.flow.patch({ tempo: glideTempo(t.from, t.to, t.seconds, s) });
      if (s >= t.seconds) { if (t.back && now >= t.back.at) this.tempo = { from: t.to, to: t.back.to, start: now, seconds: 0.25 }; else if (!t.back) this.tempo = null; }
    }
    if (this.chaos) {
      const c = this.chaos;
      if (now >= c.until) { if (c.saved) this.h.setParams(c.saved); this.h.setLook(c.look); this.chaos = null; }
      else if (now >= c.next && this.gate.take(now)) {
        // a new scramble at most every 400 ms (well under the 3-a-second cap)
        c.next = now + 400;
        const p = this.h.params(); if (p && c.saved) { const q: Record<string, number> = {}; for (const [k, v] of Object.entries(c.saved)) if (typeof v === 'number') q[k] = v * (0.4 + Math.random() * 1.2); this.h.setParams(q); }
        this.h.setLook({ hue: (Math.random() - 0.5) * 0.8, speed: 0.6 + Math.random() * 1.6, intensity: Math.min(1.2, c.look.intensity) });
      }
    }
    const age = (t: number | null) => (t === null ? null : (now - t) / 1000);
    const bo = age(this.blackoutAt), blackout = bo === null ? 0 : bo < 1.2 ? bo / 1.2 : bo < 3.7 ? 1 : bo < 4.9 ? 1 - (bo - 3.7) / 1.2 : 0;
    if (bo !== null && bo >= 4.9) this.blackoutAt = null;
    const kg = age(this.keygenAt); if (kg !== null && kg > 6.6) this.keygenAt = null;
    const tm = this.term ? age(this.term.at) : null; if (tm !== null && tm > 6.6) this.term = null;
    const hy = age(this.hyperAt); if (hy !== null && hy > 3.2) this.hyperAt = null;
    const ge = age(this.genresAt); if (ge !== null && ge > 7) this.genresAt = null;
    const sp = this.spot ? (now - this.spot.at) / 1000 : null; if (sp !== null && sp > 7.6) this.spot = null;
    const sa = age(this.spinAt); if (sa !== null && sa > 1.4) this.spinAt = null;
    // the ozo mark slows to a stop with the tape, then spins back
    const spin = sa === null ? 0 : sa < 0.7 ? (sa - (sa * sa) / 1.4) * 1.2 : 0.42 - (sa - 0.7) * 2.4;
    return {
      toast: null, blackout, spotlight: this.spot && sp !== null ? { name: this.spot.name, line: this.spot.line, t: sp } : null,
      keygen: this.keygenAt === null ? null : kg, term: this.term && tm !== null ? { lines: this.term.lines, big: this.term.big, age: tm } : null, hyperspace: this.hyperAt === null ? null : hy,
      genres: this.genresAt === null ? null : GENRES_ON_AIR.map((g) => g.name.toLowerCase()), spin, frozen: this.frozen,
    };
  }
}

// ---------- the tape: a ring buffer on the output for !rewind ----------
/** The worklet: passes sound through, keeps the last 24 s, and on "rewind" plays a tape stop, a spin back and the last
 *  4 bars again, then crossfades back to live. Every jump is crossfaded (no clicks). */
export const TAPE_WORKLET = `
class Tape extends AudioWorkletProcessor {
  constructor() { super(); this.n = Math.floor(sampleRate * 24); this.buf = [new Float32Array(this.n), new Float32Array(this.n)]; this.w = 0; this.mode = 'live'; this.port.onmessage = (e) => { if (e.data && e.data.type === 'rewind' && this.mode === 'live') this.start(e.data.bar); }; }
  start(bar) { this.mode = 'stop'; this.r = this.w; this.t = 0; this.bar = Math.min(5, Math.max(0.8, bar)); this.fade = 0; }
  read(c, pos) { const n = this.n, i = Math.floor(pos), f = pos - i, a = this.buf[c][((i % n) + n) % n], b = this.buf[c][(((i + 1) % n) + n) % n]; return a + (b - a) * f; }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0], len = out[0].length, sr = sampleRate;
    for (let k = 0; k < len; k++) {
      const l = inp[0] ? inp[0][k] : 0, r = inp[1] ? inp[1][k] : l;
      this.buf[0][this.w] = l; this.buf[1][this.w] = r; this.w = (this.w + 1) % this.n;
      let ol = l, or = r;
      if (this.mode !== 'live') {
        this.t += 1 / sr;
        let rate = 1;
        if (this.mode === 'stop') { rate = Math.max(0, 1 - this.t / 0.7); if (this.t >= 0.7) { this.mode = 'spin'; this.t = 0; } }
        else if (this.mode === 'spin') { rate = -4 * Math.sin(Math.min(1, this.t / 0.6) * Math.PI); if (this.t >= 0.6) { this.mode = 'jump'; this.t = 0; this.from = this.r; this.r = this.w - 4 * this.bar * sr; } }
        else if (this.mode === 'jump') { rate = 1; if (this.t >= 0.012) { this.mode = 'replay'; this.t = 0; } }
        else if (this.mode === 'replay') { rate = 1; if (this.t >= 4 * this.bar) { this.mode = 'back'; this.t = 0; } }
        else if (this.mode === 'back') { rate = 1; }
        this.r += rate;
        let vl = this.read(0, this.r), vr = this.read(1, this.r);
        if (this.mode === 'jump') { const x = this.t / 0.012; this.from += 1; vl = this.read(0, this.from) * (1 - x) + vl * x; vr = this.read(1, this.from) * (1 - x) + vr * x; }
        if (this.mode === 'stop' && this.t < 0.01) { const x = this.t / 0.01; vl = l * (1 - x) + vl * x; vr = r * (1 - x) + vr * x; }
        if (this.mode === 'back') { const x = Math.min(1, this.t / 0.04); vl = vl * (1 - x) + l * x; vr = vr * (1 - x) + r * x; if (x >= 1) this.mode = 'live'; }
        ol = vl; or = vr;
      }
      out[0][k] = ol; if (out[1]) out[1][k] = or;
    }
    return true;
  }
}
registerProcessor('ozo-tape', Tape);
`;
