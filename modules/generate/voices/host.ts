// The voices layer inside Generate: each part (bass, pad, lead, vocal, chip) is built-in or ours. Ours means one of
// ozo's engines (3-Osc, Wavetable, vovov, pipip) playing Generate's notes on Generate's clock, key and chords, through
// the shared timed-note bookkeeping (schedule.ts). Changes land on bar lines: the old voice releases its notes at the
// bar (envelopes, never cut) and fades out while the new one fades in; a voice that isn't ready yet leaves the
// built-in sound playing. No Web Audio engine code here: engines come from a factory (engines.ts in the browser, fakes
// in tests).
import type { MelodicBar, MelodicPart, MelodicVoices } from '../flow/engine';
import { CAPS, partCap } from './caps';
import { ENGINE_NAMES, creditLine, presetLabel } from './catalog';
import { PartPlayer, type TimedEngine } from './schedule';
import { sanitiseWord } from './sing';
import { PARTS, type CapMode, type EngineId, type PartId, type PartMode, type VoiceSpec } from './types';
import { voicesFor } from './voiceMap';

/** An engine as the host drives it. */
export interface HostEngine extends TimedEngine {
  readonly ready: Promise<void>;
  setPreset(preset: string, params?: Readonly<Record<string, number>>): void;
  /** vovov: pattern tempo; ignored by the rest. */
  setTempo?(bpm: number): void;
  /** vovov: sing these syllables (null: the style's own). */
  setSyllables?(list: string[] | null): void;
  /** vovov: poly or pattern play. */
  setMode?(mode: 'poly' | 'pattern'): void;
  /** vovov: copies per note at most (the CPU cap). */
  setStack?(n: number): void;
  /** Called with the scheduler's horizon (pipip sends its ticks here). */
  pump?(horizon: number): void;
  /** Output level, RMS 0..1, and voices sounding (for the panel and the checks). */
  level(): number;
  voices(): number;
  /** Disconnect once silent. */
  dispose(): void;
}

/** A chip tune played over Generate (chipMode). */
export interface TunePlayer {
  readonly ready: Promise<void>;
  readonly title: string;
  /** Times the song has looped back. */
  loops(): number;
  start(at: number): void;
  stop(at: number): void;
  pump(horizon: number): void;
  level(): number;
  dispose(): void;
}

export interface EngineFactory {
  engine(kind: Exclude<EngineId, 'builtin'>, ctx: BaseAudioContext, dest: AudioNode, o: { voices: number; part: PartId }): HostEngine;
  tune?(ctx: BaseAudioContext, dest: AudioNode, tune: string | null): TunePlayer;
  tunes?(): string[];
}

export interface HostDeps {
  context: () => BaseAudioContext | null;
  input: () => AudioNode | null;
  post: () => AudioNode | null;
  duck: (level: number, at: number, seconds: number) => void;
  factory: () => Promise<EngineFactory>;
  log?: (kind: 'voice' | 'sing' | 'chip', time: number, data: Record<string, unknown>) => void;
}

interface Slot {
  spec: VoiceSpec;
  engine: HostEngine;
  player: PartPlayer;
  fade: GainNode;
  level: GainNode;
  ready: boolean;
  error: string | null;
  /** Owns the part from this audio time; until `until` once it is being replaced. */
  from: number;
  until: number;
}

interface PartState {
  mode: PartMode;
  /** A voice set by hand (setVoice): wins over the map until cleared. */
  pinned: VoiceSpec | null;
  current: Slot | null;
  next: Slot | null;
  /** Switch back to built-in at the next bar. */
  toBuiltin: boolean;
  error: string | null;
}

export interface PartView {
  part: PartId; mode: PartMode; engine: EngineId; engineName: string; preset: string; presetLabel: string;
  playing: boolean; pending: boolean; pinned: boolean; level: number; voices: number; cap: number; error: string | null;
}

export interface VoicesState {
  genre: string | null;
  capMode: CapMode;
  parts: PartView[];
  /** "lead: pipip · bass: 3-Osc", empty when every part is built-in. */
  credit: string;
  chip: { on: boolean; pending: boolean; tune: string | null; loops: number; level: number };
  sing: { word: string; syllables: string[]; fromBar: number; untilBar: number } | null;
  bar: number;
}

/** Built-in layer levels the dynamics are read against (Halftime's), so a part's gain follows the music. */
const LEVEL_REF: Record<MelodicPart, number> = { bass: 0.75, pad: 0.35, lead: 0.08 };
const PART_GAIN: Record<PartId, number> = { bass: 0.9, pad: 0.55, lead: 0.5, vocal: 0.6, chip: 0.35 };
const PHRASE = 4;
const db = (x: number) => 10 ** (x / 20);

export class VoiceHost implements MelodicVoices {
  private parts = new Map<PartId, PartState>(PARTS.map((p) => [p, { mode: 'builtin', pinned: null, current: null, next: null, toBuiltin: false, error: null }]));
  private genre: string | null = null;
  private capMode: CapMode = 'studio';
  private factoryP: Promise<EngineFactory> | null = null;
  private lastBar: MelodicBar | null = null;
  private vocalRoot: number | null = null;
  private singReq: { word: string; syllables: string[] } | null = null;
  private singing: { word: string; syllables: string[]; fromBar: number; untilBar: number; slot: Slot | null } | null = null;
  private chip: { want: boolean; tune: string | null; loops: number | null; player: TunePlayer | null; on: boolean; startedBar: number } = { want: false, tune: null, loops: null, player: null, on: false, startedBar: 0 };
  private listeners = new Set<() => void>();
  private barListeners = new Set<(b: MelodicBar) => void>();
  arp = 0;

  constructor(private d: HostDeps) {}

  // ---------- the API ----------

  setGenre(genre: string | null): void {
    this.genre = genre;
    this.reconcileAll();
  }

  /** Each part built-in or ours ('all' for the A/B switch). */
  setMode(part: PartId | 'all', mode: PartMode): void {
    for (const p of part === 'all' ? PARTS : [part]) { this.parts.get(p)!.mode = mode; this.reconcile(p); }
    this.changed();
  }

  /** Pin an engine and preset on a part (it becomes ours); 'builtin' sets it back to built-in; null clears the pin. */
  setVoice(part: PartId, spec: VoiceSpec | null): void {
    const st = this.parts.get(part)!;
    if (spec && spec.engine === 'builtin') { st.pinned = null; st.mode = 'builtin'; }
    else { st.pinned = spec; if (spec) st.mode = 'ours'; }
    this.reconcile(part);
    this.changed();
  }

  setCapMode(mode: CapMode): void {
    this.capMode = mode;
    for (const p of PARTS) {
      const st = this.parts.get(p)!;
      for (const s of [st.current, st.next]) if (s) { s.player.cap = partCap(mode, p, s.spec.engine); s.engine.setStack?.(CAPS[mode].voxStack); }
    }
    this.changed();
  }

  /** vovov sings a cleaned word over the next phrase (4 bars from the next 4-bar line). */
  sing(word: string): { ok: true; word: string; syllables: string[] } | { ok: false; reason: string } {
    const r = sanitiseWord(word);
    if (!r.ok) return r;
    this.singReq = { word: r.text, syllables: r.syllables };
    this.changed();
    return { ok: true, word: r.text, syllables: r.syllables };
  }

  /** A pipip tune over Generate (ducked under it), from the next bar; off returns at the next bar. */
  chipMode(on: boolean, tune: string | null = null, loops: number | null = null): void {
    this.chip.want = on;
    if (on) { this.chip.tune = tune; this.chip.loops = loops; }
    this.changed();
  }

  async tuneNames(): Promise<string[]> { return (await this.factory()).tunes?.() ?? []; }

  onChange(f: () => void): () => void { this.listeners.add(f); return () => this.listeners.delete(f); }

  state(): VoicesState {
    const t = this.d.context()?.currentTime ?? 0;
    const parts = PARTS.map((p) => this.view(p, t));
    const playing: Partial<Record<PartId, VoiceSpec>> = {};
    for (const v of parts) if (v.playing) playing[v.part] = { engine: v.engine, preset: v.preset };
    const tuneOn = this.chip.on && this.chip.player;
    return {
      genre: this.genre, capMode: this.capMode, parts,
      credit: [creditLine(playing), tuneOn ? `tune: pipip (${this.chip.player!.title})` : ''].filter(Boolean).join(' · '),
      chip: { on: this.chip.on, pending: this.chip.want !== this.chip.on, tune: this.chip.player?.title ?? this.chip.tune, loops: this.chip.player?.loops() ?? 0, level: this.chip.player?.level() ?? 0 },
      sing: this.singing ? { word: this.singing.word, syllables: this.singing.syllables, fromBar: this.singing.fromBar, untilBar: this.singing.untilBar } : this.singReq ? { word: this.singReq.word, syllables: this.singReq.syllables, fromBar: -1, untilBar: -1 } : null,
      bar: this.lastBar?.bar ?? 0,
    };
  }

  /** The voice a part would take now (pinned, else the map's for the genre). */
  wanted(part: PartId): VoiceSpec {
    const st = this.parts.get(part)!;
    if (st.mode === 'builtin') return { engine: 'builtin', preset: 'Built-in' };
    return st.pinned ?? voicesFor(this.genre)[part];
  }

  dispose(): void {
    for (const st of this.parts.values()) for (const s of [st.current, st.next]) if (s) this.drop(s, 0);
    this.chip.player?.dispose();
    this.singing?.slot && this.drop(this.singing.slot, 0);
  }

  // ---------- Generate's hooks (flow/engine.ts MelodicVoices) ----------

  owns(part: MelodicPart, time: number): boolean {
    const s = this.parts.get(part)!.current;
    return Boolean(s && s.ready && time >= s.from && time < s.until);
  }

  pad(e: { time: number; notes: number[]; vel: number; duration: number; level: number; stab: boolean }): void {
    const s = this.slotAt('pad', e.time);
    if (!s) return;
    this.dyn(s, 'pad', e.level, e.time);
    for (const n of e.notes) s.player.play(n, e.vel, e.time, e.stab ? e.duration : e.duration * 0.98);
  }

  lead(e: { time: number; note: number; vel: number; duration: number; level: number }): void {
    const s = this.slotAt('lead', e.time);
    if (!s) return;
    this.dyn(s, 'lead', e.level, e.time);
    s.player.play(e.note, e.vel, e.time, e.duration);
  }

  bass(e: { time: number; note: number | null; vel: number; slide: boolean; glide: number; level: number }): void {
    const s = this.slotAt('bass', e.time);
    if (!s) return;
    this.dyn(s, 'bass', e.level, e.time);
    if (e.note === null) s.player.releaseAll(e.time);
    else s.player.hold(e.note, e.vel, e.time);
  }

  step(e: { time: number; step: number; stepSeconds: number; root: number; pcs: number[]; tonic: number; energy: number; density: number }): void {
    // The chip part: a keygen arpeggio over the chord, 16ths (8ths when the music is sparse).
    const s = this.slotAt('chip', e.time);
    if (!s || !e.pcs.length) return;
    if (e.density < 0.4 && e.step % 2 === 1) return;
    const tones = e.pcs.map((p) => 72 + (((p % 12) + 12) % 12)).sort((a, b) => a - b);
    const note = tones[this.arp++ % tones.length]! + (Math.floor(this.arp / tones.length) % 2 ? 12 : 0);
    s.player.play(note, 0.6 + 0.3 * e.energy, e.time, e.stepSeconds * 0.85);
  }

  /** Called at every bar line with the bar (the station API's section timing). */
  onBar(f: (b: MelodicBar) => void): () => void { this.barListeners.add(f); return () => this.barListeners.delete(f); }
  get currentBar(): MelodicBar | null { return this.lastBar; }

  bar(b: MelodicBar): void {
    this.lastBar = b;
    for (const f of this.barListeners) { try { f(b); } catch (err) { console.error('[voices] bar listener failed', err); } }
    for (const p of PARTS) this.land(p, b.time);
    this.vocalBar(b);
    this.chipBar(b);
  }

  pump(_now: number, horizon: number): void {
    for (const st of this.parts.values()) for (const s of [st.current, st.next]) if (s) { s.player.pump(horizon); s.engine.pump?.(horizon); }
    if (this.singing?.slot) { this.singing.slot.player.pump(horizon); this.singing.slot.engine.pump?.(horizon); }
    this.chip.player?.pump(horizon);
  }

  // ---------- inside ----------

  private factory(): Promise<EngineFactory> { return (this.factoryP ??= this.d.factory()); }

  private changed(): void { for (const f of this.listeners) { try { f(); } catch { /* a listener never stops the music */ } } }

  private slotAt(part: PartId, time: number): Slot | null {
    const s = this.parts.get(part)!.current;
    return s && s.ready && time >= s.from && time < s.until ? s : null;
  }

  /** The part's gain follows Generate's own level for that layer, gently. */
  private dyn(s: Slot, part: MelodicPart, level: number, t: number): void {
    const g = Math.min(1.5, Math.max(0, level / LEVEL_REF[part]));
    s.level.gain.setTargetAtTime(g, t, 0.4);
  }

  private view(p: PartId, t: number): PartView {
    const st = this.parts.get(p)!;
    const s = st.current && st.current.until > t ? st.current : null;
    const spec = s?.spec ?? (st.mode === 'ours' ? this.wanted(p) : { engine: 'builtin' as EngineId, preset: 'Built-in' });
    return {
      part: p, mode: st.mode, engine: spec.engine, engineName: ENGINE_NAMES[spec.engine], preset: spec.preset, presetLabel: presetLabel(spec.engine, spec.preset),
      playing: Boolean(s && s.ready && t >= s.from), pending: Boolean(st.next) || st.toBuiltin, pinned: Boolean(st.pinned),
      level: s?.engine.level() ?? 0, voices: s?.engine.voices() ?? 0, cap: partCap(this.capMode, p, spec.engine), error: st.error,
    };
  }

  private same(a: VoiceSpec | null | undefined, b: VoiceSpec): boolean {
    return Boolean(a) && a!.engine === b.engine && a!.preset === b.preset && JSON.stringify(a!.params ?? {}) === JSON.stringify(b.params ?? {}) && (a!.trimDb ?? 0) === (b.trimDb ?? 0);
  }

  private reconcileAll(): void { for (const p of PARTS) this.reconcile(p); this.changed(); }

  /** Make the part head for its wanted voice: a new slot is built now and lands at the first bar line once ready. */
  private reconcile(part: PartId): void {
    const st = this.parts.get(part)!;
    const want = this.wanted(part);
    if (want.engine === 'builtin') {
      if (st.next) { this.drop(st.next, 0); st.next = null; }
      st.toBuiltin = Boolean(st.current);
      return;
    }
    st.toBuiltin = false;
    if (this.same(st.next?.spec, want)) return;
    if (!st.next && this.same(st.current?.spec, want) && st.current!.until === Infinity) return;
    if (st.next) { this.drop(st.next, 0); st.next = null; }
    const ctx = this.d.context(), input = this.d.input();
    if (!ctx || !input) { st.error = 'press Play first'; return; }
    st.error = null;
    const fade = ctx.createGain();
    fade.gain.value = 0;
    const level = ctx.createGain();
    level.gain.value = 1;
    const trim = ctx.createGain();
    trim.gain.value = db(want.trimDb ?? 0) * PART_GAIN[part];
    fade.connect(level).connect(trim).connect(input);
    // Placeholder until the factory resolves: a slot is only used once `ready`.
    const pendingEngine: HostEngine = { ready: Promise.resolve(), noteOnAt() {}, noteOffAt() {}, setPreset() {}, level: () => 0, voices: () => 0, dispose() {} };
    const slot: Slot = { spec: want, engine: pendingEngine, player: new PartPlayer(pendingEngine, CAPS[this.capMode].voices[part]), fade, level, ready: false, error: null, from: Infinity, until: Infinity };
    (slot as Slot & { trim?: GainNode }).trim = trim;
    st.next = slot;
    void this.factory().then(async (f) => {
      if (st.next !== slot) return;
      const eng = f.engine(want.engine as Exclude<EngineId, 'builtin'>, ctx, fade, { voices: CAPS[this.capMode].voices[part] + 2, part });
      slot.engine = eng;
      slot.player = new PartPlayer(eng, partCap(this.capMode, part, want.engine));
      await eng.ready;
      eng.setStack?.(CAPS[this.capMode].voxStack);
      eng.setPreset(want.preset, want.params);
      if (part === 'vocal') eng.setMode?.('pattern');
      if (st.next === slot) slot.ready = true;
      else this.drop(slot, 0);
      this.changed();
    }).catch((err: unknown) => {
      if (st.next === slot) { st.next = null; st.error = `${ENGINE_NAMES[want.engine]} could not start: ${(err as Error)?.message ?? err}`; }
      this.drop(slot, 0);
      this.changed();
    });
  }

  /** At a bar line: a ready voice takes over (crossfade), or the part goes back to built-in. */
  private land(part: PartId, t: number): void {
    const st = this.parts.get(part)!;
    const barS = this.lastBar?.barSeconds ?? 2;
    const take = st.next && st.next.ready;
    if (!take && !st.toBuiltin) return;
    const old = st.current;
    if (old) {
      old.until = t;
      old.player.releaseAll(t);
      old.fade.gain.cancelScheduledValues(t);
      old.fade.gain.setTargetAtTime(0, t, Math.max(0.05, barS / 6));
      this.drop(old, t + barS + 2);
    }
    if (take) {
      const s = st.next!;
      s.from = t;
      s.fade.gain.cancelScheduledValues(t);
      s.fade.gain.setValueAtTime(0, t);
      s.fade.gain.setTargetAtTime(1, t, Math.max(0.03, barS / 12));
      st.current = s;
      st.next = null;
      this.d.log?.('voice', t, { part, engine: s.spec.engine, engine_name: ENGINE_NAMES[s.spec.engine], preset: s.spec.preset, genre: this.genre, runs_on: 'script' });
    } else {
      st.current = null;
      this.d.log?.('voice', t, { part, engine: 'builtin', engine_name: 'built-in', genre: this.genre, runs_on: 'script' });
    }
    st.toBuiltin = false;
    if (part === 'vocal') this.vocalRoot = null;
    this.changed();
  }

  /** Dispose a slot once its tail is over (`at` in audio time; 0 = now). */
  private drop(s: Slot, at: number): void {
    const ctx = this.d.context();
    const ms = ctx && at > 0 ? Math.max(0, (at - ctx.currentTime) * 1000) : 0;
    const go = () => {
      try { s.engine.dispose(); } catch { /* gone */ }
      for (const n of [s.fade, s.level, (s as Slot & { trim?: GainNode }).trim]) { try { n?.disconnect(); } catch { /* gone */ } }
    };
    if (ms > 0 && typeof setTimeout === 'function') setTimeout(go, ms); else go();
  }

  /** The vocal part: vovov's style pattern held on the chord root, re-struck each phrase so it never drifts off the bar. */
  private vocalBar(b: MelodicBar): void {
    const phraseStart = (b.bar - 1) % PHRASE === 0;
    // Singing: starts on a phrase line, lasts one phrase, then the style's own syllables come back.
    if (this.singing && b.bar >= this.singing.untilBar) {
      const s = this.singing;
      this.singing = null;
      if (s.slot) { s.slot.player.releaseAll(b.time); s.slot.fade.gain.setTargetAtTime(0, b.time, 0.1); this.drop(s.slot, b.time + b.barSeconds); }
      else this.parts.get('vocal')!.current?.engine.setSyllables?.(null);
      this.d.log?.('sing', b.time, { done: s.word });
      this.changed();
    }
    if (this.singReq && phraseStart) this.startSing(b);
    const s = this.slotAt('vocal', b.time);
    if (!s) return;
    s.engine.setTempo?.(b.tempo);
    const root = 52 + ((b.root - 4 + 12) % 12);
    if (phraseStart || root !== this.vocalRoot) {
      s.player.releaseAll(b.time);
      s.player.hold(root, 0.55 + 0.4 * b.energy, b.time);
      this.vocalRoot = root;
    }
  }

  private startSing(b: MelodicBar): void {
    const req = this.singReq!;
    this.singReq = null;
    const vocal = this.slotAt('vocal', b.time);
    const until = b.bar + PHRASE;
    if (vocal?.engine.setSyllables) {
      vocal.engine.setSyllables(req.syllables);
      this.singing = { ...req, fromBar: b.bar, untilBar: until, slot: null };
    } else {
      // The vocal part is built-in (silent): a vovov voice comes in just for this phrase.
      const ctx = this.d.context(), input = this.d.input();
      if (!ctx || !input) return;
      const fade = ctx.createGain(); fade.gain.value = 0;
      const level = ctx.createGain(); level.gain.value = db(-5) * PART_GAIN.vocal;
      fade.connect(level).connect(input);
      const at = b.time, root = 52 + ((b.root - 4 + 12) % 12), bpm = b.tempo, spec = voicesFor(this.genre).vocal;
      const preset = spec.engine === 'vox' ? spec.preset : 'halftime_dark_growl_vowel';
      const holder: { slot: Slot | null } = { slot: null };
      this.singing = { ...req, fromBar: b.bar, untilBar: until, slot: null };
      const sing = this.singing;
      void this.factory().then(async (f) => {
        const eng = f.engine('vox', ctx, fade, { voices: 2, part: 'vocal' });
        await eng.ready;
        eng.setStack?.(CAPS[this.capMode].voxStack);
        eng.setPreset(preset);
        eng.setMode?.('pattern');
        eng.setTempo?.(bpm);
        eng.setSyllables?.(req.syllables);
        const slot: Slot = { spec: { engine: 'vox', preset }, engine: eng, player: new PartPlayer(eng, 1), fade, level, ready: true, error: null, from: at, until: Infinity };
        holder.slot = slot;
        if (this.singing !== sing) { this.drop(slot, 0); return; }
        sing.slot = slot;
        // Late (the engine took a while to load): come in at the next bar line still inside the phrase.
        const c = this.d.context()!;
        const barS = this.lastBar?.barSeconds ?? 2;
        let t = at;
        while (t < c.currentTime + 0.05) t += barS;
        fade.gain.setValueAtTime(0, t);
        fade.gain.setTargetAtTime(1, t, 0.03);
        slot.player.hold(root, 0.8, t);
      }).catch(() => { if (this.singing === sing) this.singing = null; });
    }
    this.d.log?.('sing', b.time, { word: req.word, syllables: req.syllables, bars: PHRASE, runs_on: 'script' });
    this.changed();
  }

  /** chipMode: a pipip tune from the bar line, Generate ducked under it; back at the bar line after. */
  private chipBar(b: MelodicBar): void {
    const c = this.chip;
    if (c.on && c.loops !== null && c.player && c.player.loops() >= c.loops) c.want = false;
    if (c.want && !c.on && !c.player) {
      const ctx = this.d.context(), post = this.d.post();
      if (!ctx || !post) return;
      void this.factory().then(async (f) => {
        if (!f.tune || !c.want || c.player) return;
        const p = f.tune(ctx, post, c.tune);
        c.player = p;
        await p.ready;
        this.changed();
      }).catch((err: unknown) => { c.want = false; this.d.log?.('chip', b.time, { error: String((err as Error)?.message ?? err) }); this.changed(); });
      return;
    }
    if (c.want && !c.on && c.player) {
      c.player.start(b.time);
      this.d.duck(0.12, b.time, 0.4);
      c.on = true;
      c.startedBar = b.bar;
      this.d.log?.('chip', b.time, { on: true, tune: c.player.title, engine: 'pipip', runs_on: 'script' });
      this.changed();
    } else if (!c.want && c.on && c.player) {
      const p = c.player;
      p.stop(b.time);
      this.d.duck(1, b.time, 0.8);
      c.on = false;
      c.player = null;
      const ctx = this.d.context();
      setTimeout(() => p.dispose(), Math.max(0, ((b.time - (ctx?.currentTime ?? 0)) + 1) * 1000));
      this.d.log?.('chip', b.time, { on: false });
      this.changed();
    }
  }
}
