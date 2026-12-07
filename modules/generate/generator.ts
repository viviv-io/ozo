// The generator: Sterope's flow engine (forked in ./flow) playing your library through the sample layer, credited as it
// plays, logged, and readable by Holo. One object a page holds; no AudioContext exists before play().

import { TapeDeck, withDeck } from '../bus/playable';
import type { HoloSignal } from '../holo/signal';
import { B, HALFTIME, VT_ANCHORS, energyPoint } from './anchors';
import { FlowSource } from './flow/engine';
import { chordKey, HarmonyLane, requestFor } from './harmonyLane';
import { canPlay, type GenIndex, type IndexRow } from './genindex';
import { PlayLog, httpSink, sessionId, type LogKind, type LogSink } from './log';
import { SampleLayer, type BufferStore, type Loader, type SoundEvent } from './samples';
import { SignalReader } from './signal';
import { MOODS, NEUTRAL, hatCeiling, moodOf, tiltOf, type Dials, type Prefer } from './steer';
import { GENRE_ANCHORS, anchorFor, genreId, genreName } from './voices/genres';
import { VoiceHost, type EngineFactory } from './voices/host';
import { MoodDriver } from './mood/driver';
import type { CapMode } from './voices/types';

export interface CreditLine { id: string; line: string; rights: string; role: string; at: number }

export interface GeneratorOptions {
  index: GenIndex;
  seed?: number;
  loader?: Loader;
  store?: BufferStore;
  /** null: keep the log in memory (tests, demos without the server). */
  sink?: LogSink | null;
  context?: () => AudioContext;
  timers?: boolean;
  /** How long Play waits for the first kit to decode before starting on the synth voices. */
  primeMs?: number;
  /** Where the voices layer gets its engines (default: voices/engines.ts, loaded in the browser on first use). */
  voiceFactory?: () => Promise<EngineFactory>;
  /** 'stream' caps voices harder (the 24/7 station). */
  capMode?: CapMode;
}

export interface GenState {
  playing: boolean; key: string; chord: string; roman: string; progression: string; tempo: number; leader: string; bar: number;
  energy: number; mood: string; sounds: number; fallbacks: number;
  /** The genre set by setGenre (null: the energy dial walks Halftime and Jungle). */
  genre: string | null;
  /** Which of our engines play which part ("lead: pipip · bass: 3-Osc"); empty when all built-in. */
  voices: string;
}

export class Generator {
  readonly flow: FlowSource;
  readonly layer: SampleLayer;
  readonly log: PlayLog;
  readonly harmony: HarmonyLane;
  /** The voices layer: ozo's own engines on Generate's parts (built-in until switched). */
  readonly voices: VoiceHost;
  /** modom: moods and transitions on the bar grid (mood/driver.ts). */
  readonly modom: MoodDriver;
  /** The playable tape on the output (modules/bus/playable): the ozo logo's powers act on it. */
  deck: TapeDeck | null = null;
  readonly seed: number;
  private genre: string | null = null;
  /** The key's tonic for the harmony lane ('B'), or a whole key ('C# lydian'). */
  private keyName = 'B';
  private reader = new SignalReader();
  private credits: CreditLine[] = [];
  private listeners = new Set<(c: CreditLine) => void>();
  private ctx: AudioContext | null = null;
  private dials: Dials = { ...NEUTRAL };
  private prefer: Prefer = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private rows = new Map<string, IndexRow>();
  private started = false;

  constructor(private o: GeneratorOptions) {
    this.seed = o.seed ?? (Math.floor(Math.random() * 1e6) + 1);
    const rows = o.index.rows.filter(canPlay);
    for (const r of rows) this.rows.set(r.id, r);
    this.log = new PlayLog(sessionId(this.seed), o.sink === undefined ? httpSink : o.sink);
    // Real chords from theory, steered by the mood and dials; logged when a new plan comes.
    this.harmony = new HarmonyLane(this.seed, () => requestFor(moodOf(this.dials, this.prefer), this.dials, this.leaderName(), this.keyName), (e) => {
      this.log.add('plan', this.now(), { bar: e.bar, reason: e.reason, key: e.plan.key, progression: e.plan.progression.romans.join(' '), progression_name: e.plan.progression.name, chord_bars: e.plan.chord_bars, mood_word: e.request.mood, genre: e.request.genre, why: e.plan.why, runs_on: e.plan.runs_on });
    });
    this.layer = new SampleLayer(rows, {
      seed: this.seed, loader: o.loader, store: o.store, onSound: (e) => this.sounded(e),
      // Tonal samples are pitched to the chord that sounds (drums stay exempt).
      key: () => { const c = this.harmony.current(); return c ? chordKey(c) : this.flow.snapshot().key; },
      onLeftOut: (row, d) => this.log.add('key', this.now(), { id: row.id, path: row.path, decision: d.reason }),
    });
    this.voices = new VoiceHost({
      context: () => this.flow.audioContext,
      input: () => this.flow.inputNode,
      post: () => this.flow.postNode,
      duck: (level, at, seconds) => this.flow.duck(level, at, seconds),
      factory: o.voiceFactory ?? (() => import('./voices/engines').then((m) => m.factory)),
      log: (kind: LogKind, time, data) => {
        this.log.add(kind, time, data);
        if (kind === 'voice') this.log.add('credits', time, { voices: this.voices.state().credit || 'built-in', runs_on: 'script' });
      },
    });
    if (o.capMode) this.voices.setCapMode(o.capMode);
    this.modom = new MoodDriver({
      onBar: (f) => this.voices.onBar(f),
      steer: (d, seconds) => this.steer(d, seconds, { keepGenre: true }),
      log: (kind, time, data) => this.log.add(kind, time, data),
      now: () => this.flow?.audioContext?.currentTime ?? null,
    }, this.seed);
    this.flow = new FlowSource([...VT_ANCHORS, ...GENRE_ANCHORS], HALFTIME, {
      tonic: B,
      melodic: this.voices,
      insert: (ctx) => withDeck(this.modom.stage.build(ctx), (this.deck = new TapeDeck(ctx))),
      timers: o.timers,
      voices: this.layer,
      harmony: this.harmony,
      onChord: (c, bar, time) => {
        const l = this.harmony.current();
        this.log.add('chord', time, { bar, chord: c.name, root: c.root, pcs: c.pcs, roman: l?.name === c.name ? l.roman : null, key: l?.name === c.name ? l.key : 'engine', progression: l?.name === c.name ? l.progression : null });
      },
      context: () => this.ctx ?? (this.ctx = (o.context ? o.context() : new AudioContext({ latencyHint: 'playback' }))),
    });
    this.flow.setSeed(this.seed);
    this.steer({}, 0);
  }

  private sounded(e: SoundEvent): void {
    this.log.hit(e.row.id);
    if (!e.first) return;
    const c: CreditLine = { id: e.row.id, line: e.row.credit.line, rights: e.row.rights, role: e.row.role, at: e.time };
    this.credits.push(c);
    this.log.add('sample', e.time, { id: e.row.id, path: e.row.path, role: e.row.role, lane: e.lane, credit: e.row.credit, rights: e.row.rights, export: e.row.export, key: e.key.reason, semitones: e.key.semitones });
    for (const f of this.listeners) f(c);
  }

  /** Must start from a click (autoplay rules). Creates the AudioContext, decodes the first kit, then plays. */
  async play(): Promise<void> {
    const ctx = this.flow.audioContext ?? (this.ctx ??= this.o.context ? this.o.context() : new AudioContext({ latencyHint: 'playback' }));
    const first = !this.flow.audioContext;
    if (first) {
      await Promise.race([this.layer.prime(ctx), new Promise((r) => setTimeout(r, this.o.primeMs ?? 2500))]);
      this.log.add('start', ctx.currentTime, { seed: this.seed, anchors: VT_ANCHORS.map((a) => a.id), key: 'B minor', sounds: this.rows.size, renderer: 'ozo Generate: Web Audio', models: 'none for audio', runs_on: 'script' });
      this.logSteer(0);
    } else {
      this.log.add('start', ctx.currentTime, { resumed: true });
    }
    await this.flow.play();
    this.started = true;
    if (this.flushTimer === null && this.o.timers !== false) this.flushTimer = setInterval(() => { this.log.tick(this.now()); void this.log.flush(); }, 5000);
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.flow.pause();
    if (this.flushTimer !== null) { clearInterval(this.flushTimer); this.flushTimer = null; }
    void this.log.close(this.now());
  }

  dispose(): void { this.stop(); this.voices.dispose(); if (this.flow.audioContext) this.flow.dispose(); this.ctx = null; }

  /** Move any dials (0..1); the engine glides there over `seconds`. Logged with the mood it adds up to. */
  steer(d: Partial<Dials>, seconds = 8, o: { keepGenre?: boolean } = {}): void {
    const before = this.dials.energy;
    // A pinned genre plays as written: moving the energy dial hands the music back to the Halftime-Jungle walk
    // (sections keep the genre and move only the tilt).
    if (d.energy !== undefined && this.genre !== null && Number(d.energy) !== before && !o.keepGenre) { this.genre = null; this.voices.setGenre(null); }
    this.dials = { ...this.dials, ...Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Math.max(0, Math.min(1, Number(v)))])) };
    if ((this.dials.energy !== before || seconds === 0) && this.genre === null) {
      const p = energyPoint(this.dials.energy);
      this.flow.setPoint(p.energy, HALFTIME.warmth, seconds);
      this.flow.setSoundscape(p.soundscape);
    }
    this.flow.setTilt(tiltOf(this.dials), seconds);
    this.layer.setHatCeiling(hatCeiling(this.dials.brightness));
    this.layer.setPrefer(this.prefer);
    if (this.flow.audioContext) this.logSteer(seconds);
  }

  /** A named mood: its dials and its lean on the sample picks, crossfaded over `seconds`. */
  setMood(id: string, seconds = 12): void {
    const m = MOODS.find((x) => x.id === id);
    if (!m) return;
    this.prefer = m.prefer;
    this.steer(m.dials, seconds);
  }

  /**
   * A genre ('footwork', 'keygen', 'dnb', 'Deep dubstep' ...; see voices/genres.ts), blended in over its crossfade,
   * with its voice map for the parts that are ours. null hands back to the energy dial. Returns the id, or null when
   * the name isn't a genre.
   */
  setGenre(name: string | null, seconds?: number): string | null {
    if (name === null) { this.genre = null; this.voices.setGenre(null); this.steer({ energy: this.dials.energy }, 0); this.modom.genreChange(null); return null; }
    const id = genreId(name);
    if (!id) return null;
    this.genre = id;
    this.flow.setMood(anchorFor(id), seconds);
    this.voices.setGenre(id);
    this.modom.genreChange(id);
    this.log.add('genre', this.now(), { genre: id, name: genreName(id), anchor: anchorFor(id), runs_on: 'script' });
    return id;
  }

  get genreNow(): string | null { return this.genre; }

  /** The home key: a tonic ('F#') keeps the dials' scale on it; with a scale ('C# lydian') the scale holds too. */
  setKey(key: string): void {
    const m = /^\s*([A-Ga-g])([#b♯♭]?)\s*(.*)$/.exec(key);
    if (!m) throw new Error(`not a key: ${key}`);
    const tonic = m[1]!.toUpperCase() + (m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : m[2]);
    const scale = (m[3] ?? '').trim().toLowerCase().replace(/^m$|^min$/, 'minor').replace(/^maj$/, 'major');
    this.keyName = scale ? `${tonic} ${scale}` : tonic;
    const pcs: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const pc = (pcs[tonic[0]!]! + (tonic[1] === '#' ? 1 : tonic[1] === 'b' ? -1 : 0) + 12) % 12;
    this.flow.setTonic(pc);
    this.log.add('key', this.now(), { home: this.keyName, tonic: pc, by: 'setKey' });
  }

  get key(): string { return this.keyName; }

  /** Kept for older callers: energy alone. */
  setEnergy(e: number, seconds = 8): void { this.steer({ energy: e }, seconds); }

  /** The mood the dials add up to ('custom' once a dial moves off a preset), and the dials. */
  mood(): { id: string; name: string; dials: Dials; prefer: Prefer } {
    const id = moodOf(this.dials, this.prefer);
    return { id, name: MOODS.find((m) => m.id === id)?.name ?? 'Custom', dials: { ...this.dials }, prefer: this.prefer };
  }

  private logSteer(seconds: number): void {
    const r = (x: number) => Math.round(x * 100) / 100;
    const m = this.mood();
    this.log.add('steer', this.now(), { mood: m.id, prefer: m.prefer, glide: seconds, dials: Object.fromEntries(Object.entries(m.dials).map(([k, v]) => [k, r(v)])) });
  }

  private leaderName(): string {
    const l = this.flow.snapshot().leader;
    if (l === 'vt-jungle') return 'Jungle';
    if (l === 'vt-halftime') return 'Halftime';
    return [...GENRE_ANCHORS].find((a) => a.id === l)?.name ?? 'Halftime';
  }

  private now(): number { return this.flow.audioContext?.currentTime ?? 0; }

  state(): GenState {
    const s = this.flow.snapshot();
    return {
      playing: this.flow.isPlaying, key: this.harmony.current()?.key ?? 'B minor', chord: s.chord, roman: this.harmony.current()?.roman ?? '',
      progression: this.harmony.current()?.progression ?? '', tempo: Math.round(s.played), leader: this.leaderName(),
      bar: s.bar, energy: this.dials.energy, mood: this.mood().name, sounds: this.layer.heardIds().length, fallbacks: this.layer.fallbacks,
      genre: this.genre, voices: this.voices.state().credit,
    };
  }

  /** Every sound that has played, in the order it first sounded. */
  creditLines(): readonly CreditLine[] { return this.credits; }
  onCredit(f: (c: CreditLine) => void): () => void { this.listeners.add(f); return () => this.listeners.delete(f); }

  /** For Holo: `new HoloEngine(canvas, { signal: () => gen.signal() })`. */
  signal(): HoloSignal {
    const ctx = this.flow.audioContext;
    return this.reader.read(this.flow.analyserNode, ctx?.sampleRate ?? 48000, this.flow.isPlaying);
  }
}
