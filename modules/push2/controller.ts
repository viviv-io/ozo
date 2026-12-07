// Push 2 in senes: the controller. It reads push-mapper's normalized events (pads, buttons, encoders, touch strip) and
// turns them into senes's own commands (launch, scene, stop, record, tempo, volume, selection), so the screen and Push
// always show the same state; and it works out what every LED should show from that state. Pure TypeScript: no DOM,
// no MIDI. Tests drive it with a fake senes.
//
// The owner's Push habits (Performance/README.md) carried over: scenes on the right-hand column, Session held + a pad
// fires that pad's scene row, Device puts the selected track's first 8 parameters on the encoders and the page
// buttons step through them, Mix puts track levels there, launches land on senes's quantise.
import {
  PUSH2_BUTTONS, PUSH2_LOWER_CCS, PUSH2_SCENE_CCS, PUSH2_UPPER_CCS, push2PadNote, type NormalizedMidiEvent,
} from '@quasar/push-mapper';
import { fit, fromUnit, toUnit, type ParamSpec } from '../synths/engine/types';
import { AMBER, GREEN, RED, WHITE, type Level, type Rgb } from './colors';
import {
  type Bank, type NoteLayout, SCALE_NAMES, cellToPad, clampBank, moveBank, padIsRoot, padToCell, padToNote, padsForNote,
} from './layout';

/** What the controller needs from senes: a subset of its DawModel (the transport, or a second window's mirror). */
export interface SenesModel {
  readonly song: {
    name: string;
    bpm: number;
    tracks: readonly { name: string; color: string; instrument: string; preset: string }[];
    scenes: readonly { name: string }[];
    slots: readonly (readonly (string | null)[])[];
    clips: Readonly<Record<string, { name: string; length: number }>>;
  };
  readonly running: boolean;
  readonly recording: boolean;
  readonly muted: readonly boolean[];
  readonly soloed: readonly boolean[];
  readonly volume: readonly number[];
  readonly selection: { cell: { t: number; s: number } | null };
  view(): {
    pos: number;
    tracks: readonly { playing: { scene: number; progress: number } | null; next: { scene: number } | 'stop' | 'arr' | null }[];
  };
  setTempo(bpm: number): void;
  setRecording(on: boolean): void;
  launch(t: number, s: number): void;
  launchScene(s: number): void;
  stopTrack(t: number): void;
  stopAll(): void;
  setMute(t: number, on: boolean): void;
  setSolo(t: number, on: boolean): void;
  setVolume(t: number, v: number): void;
  setSelection(patch: { cell?: { t: number; s: number } | null }): void;
}

/** A track's sound, for note mode and the Device page. */
export interface SenesEngine {
  readonly params: readonly ParamSpec[];
  getParam(id: string): number;
  setParam(id: string, v: number): void;
  noteOn(note: number, velocity?: number): void;
  noteOff(note: number): void;
  pitchBend?(semitones: number): void;
}

/** What the page adds: things the model doesn't hold. */
export interface SenesExtras {
  /** Play or stop, as the page's Space does. */
  toggle(): void;
  /** Load sounds (needs a user gesture the first time; a Push press counts in Chrome only after a page click). */
  ready(): Promise<void>;
  /** The engine of track t, once loaded. */
  engine(t: number): SenesEngine | null;
  /** A track's colour as RGB (the page resolves the CSS colour). */
  trackRgb(t: number): Rgb;
  master?: { get(): number; set(v: number): void };
  metronome?: { on(): boolean; set(on: boolean): void };
}

export type PadMode = 'session' | 'note';
export type EncoderMode = 'mix' | 'device';
export interface LedSpec { rgb: Rgb; level: Level; anim?: 'pulse'; from?: { rgb: Rgb; level: Level } }
export interface LedPicture { pads: Map<number, LedSpec>; buttons: Map<number, LedSpec> }

export interface EncoderLabel { label: string; value: string; unit: number }

const TEMPO_MIN = 60, TEMPO_MAX = 200;
/** Encoder ticks for a full sweep (the manual: about 210 per turn on the track encoders). */
const SWEEP = 200;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class Push2Controller {
  padMode: PadMode = 'session';
  encMode: EncoderMode = 'mix';
  bank: Bank = { track: 0, scene: 0 };
  devicePage = 0;
  layout: NoteLayout = { root: 9, scale: 'minor', octave: 3 };
  /** Last message for the display's status line. */
  notice = '';
  private held = new Set<string>();
  private sounding = new Map<number, number>(); // pad -> note (note mode)
  private touched = new Set<number>(); // encoder index touched
  private taps: number[] = [];

  constructor(
    private readonly model: SenesModel,
    private readonly extras: SenesExtras,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get selectedTrack(): number {
    return clamp(this.model.selection.cell?.t ?? 0, 0, Math.max(0, this.model.song.tracks.length - 1));
  }
  get selectedScene(): number {
    return this.model.selection.cell?.s ?? 0;
  }

  /** One normalized event from push-mapper (User port only). */
  handle(e: NormalizedMidiEvent): void {
    switch (e.type) {
      case 'pad-press': return this.pad(e.note, e.velocity, true);
      case 'pad-release': return this.pad(e.note, e.velocity, false);
      case 'button-press': this.held.add(e.controlId); return this.button(e.controlId);
      case 'button-release': this.held.delete(e.controlId); return this.release(e.controlId);
      case 'encoder-rotate': return this.encoder(e.controlId, e.delta);
      case 'encoder-touch': {
        const i = encoderIndex(e.controlId);
        if (i !== null) { if (e.touched) this.touched.add(i); else this.touched.delete(i); }
        return;
      }
      case 'touch-strip-move': return this.strip(e.normalizedValue);
      default: return;
    }
  }

  private has(id: string): boolean { return this.held.has(id); }

  /* ---- pads ---- */

  private pad(note: number, velocity: number, down: boolean): void {
    if (this.padMode === 'note') return this.notePad(note, velocity, down);
    if (!down) return;
    const cell = padToCell(note, this.bank);
    if (!cell) return;
    const { t, s } = cell;
    const song = this.model.song;
    // Session held (the owner's habit) or Shift: the pad fires its whole scene row.
    if (this.has('session') || this.has('shift')) { if (s < song.scenes.length) void this.go(() => this.model.launchScene(s)); return; }
    if (t >= song.tracks.length || s >= song.scenes.length) return;
    if (this.has('stopClip')) { this.model.stopTrack(t); return; }
    if (this.has('mute')) { this.model.setMute(t, !this.model.muted[t]); return; }
    if (this.has('solo')) { this.model.setSolo(t, !this.model.soloed[t]); return; }
    this.model.setSelection({ cell: { t, s } });
    if (this.has('select')) return;
    // A pad on an empty slot stops its track, as on Push.
    if (song.slots[t]?.[s]) void this.go(() => this.model.launch(t, s));
    else this.model.stopTrack(t);
  }

  private notePad(pad: number, velocity: number, down: boolean): void {
    const e = this.extras.engine(this.selectedTrack);
    if (down) {
      const n = padToNote(pad, this.layout);
      if (n === null) return;
      this.sounding.set(pad, n);
      if (e) e.noteOn(n, Math.max(0.05, velocity));
      else void this.extras.ready();
    } else {
      const n = this.sounding.get(pad);
      this.sounding.delete(pad);
      if (n !== undefined) e?.noteOff(n);
    }
  }

  /** Release every note this controller started (mode change, disconnect). */
  allNotesOff(): void {
    const e = this.extras.engine(this.selectedTrack);
    for (const n of this.sounding.values()) e?.noteOff(n);
    this.sounding.clear();
  }

  private async go(run: () => void): Promise<void> {
    try { await this.extras.ready(); } catch { /* sounds will load on the next page click */ }
    run();
  }

  /* ---- buttons ---- */

  private button(id: string): void {
    const B = PUSH2_BUTTONS;
    const song = this.model.song;
    const scene = /^scene-(\d)$/.exec(id);
    if (scene) {
      const s = this.bank.scene + Number(scene[1]) - 1;
      if (s < song.scenes.length) void this.go(() => this.model.launchScene(s));
      return;
    }
    const lower = /^lower-(\d)$/.exec(id);
    if (lower) {
      const t = this.bank.track + Number(lower[1]) - 1;
      if (t >= song.tracks.length) return;
      if (this.has('stopClip')) this.model.stopTrack(t);
      else if (this.has('mute')) this.model.setMute(t, !this.model.muted[t]);
      else if (this.has('solo')) this.model.setSolo(t, !this.model.soloed[t]);
      else { this.allNotesOff(); this.model.setSelection({ cell: { t, s: this.selectedScene } }); }
      return;
    }
    const upper = /^upper-(\d)$/.exec(id);
    if (upper) {
      // The row above the display is each track's on/off (Live's track activator); Shift solos.
      const t = this.bank.track + Number(upper[1]) - 1;
      if (t >= song.tracks.length) return;
      if (this.has('shift')) this.model.setSolo(t, !this.model.soloed[t]);
      else this.model.setMute(t, !this.model.muted[t]);
      return;
    }
    switch (id) {
      case 'play': this.extras.toggle(); return;
      case 'record': this.model.setRecording(!this.model.recording); return;
      case 'stopClip': if (this.has('shift')) this.model.stopAll(); return;
      case 'metronome':
        if (this.extras.metronome) this.extras.metronome.set(!this.extras.metronome.on());
        else this.notice = 'senes has no metronome yet';
        return;
      case 'tapTempo': return this.tap();
      case 'upArrow': case 'downArrow': case 'leftArrow': case 'rightArrow': {
        if (this.padMode === 'note' && (id === 'upArrow' || id === 'downArrow')) { this.octave(id === 'upArrow' ? 1 : -1); return; }
        const dir = id.replace('Arrow', '') as 'up' | 'down' | 'left' | 'right';
        this.bank = moveBank(this.bank, dir, this.has('shift'), song.tracks.length, song.scenes.length);
        return;
      }
      case 'octaveUp': this.octave(1); return;
      case 'octaveDown': this.octave(-1); return;
      case 'note': this.allNotesOff(); this.padMode = 'note'; return;
      case 'session': this.allNotesOff(); this.padMode = 'session'; return;
      case 'scale': {
        if (this.has('shift')) this.layout = { ...this.layout, root: (this.layout.root + 1) % 12 };
        else this.layout = { ...this.layout, scale: SCALE_NAMES[(SCALE_NAMES.indexOf(this.layout.scale) + 1) % SCALE_NAMES.length]! };
        this.allNotesOff();
        return;
      }
      case 'mix': this.encMode = 'mix'; return;
      case 'device': this.encMode = 'device'; this.devicePage = 0; return;
      case 'pageLeft': case 'pageRight': {
        const d = id === 'pageRight' ? 1 : -1;
        if (this.encMode === 'device') this.devicePage = clamp(this.devicePage + d, 0, Math.max(0, this.devicePages() - 1));
        else this.bank = clampBank({ ...this.bank, track: this.bank.track + 8 * d }, song.tracks.length, song.scenes.length);
        return;
      }
      default: void B; return;
    }
  }

  private release(_id: string): void { /* modifiers are read from `held` */ }

  private octave(d: number): void {
    this.allNotesOff();
    this.layout = { ...this.layout, octave: clamp(this.layout.octave + d, 0, 8) };
  }

  private tap(): void {
    const t = this.now();
    this.taps = [...this.taps.filter((x) => t - x < 2000), t].slice(-5);
    if (this.taps.length < 2) return;
    const gaps = this.taps.slice(1).map((x, i) => x - this.taps[i]!);
    const bpm = 60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length);
    this.model.setTempo(clamp(Math.round(bpm * 10) / 10, TEMPO_MIN, TEMPO_MAX));
  }

  /* ---- encoders and strip ---- */

  devicePages(): number {
    const e = this.extras.engine(this.selectedTrack);
    return e ? Math.ceil(e.params.length / 8) : 0;
  }

  private deviceParam(i: number): ParamSpec | null {
    return this.extras.engine(this.selectedTrack)?.params[this.devicePage * 8 + i] ?? null;
  }

  private encoder(id: string, delta: number): void {
    const fine = this.has('shift') ? 0.2 : 1;
    if (id === 'encoder-tempo') {
      const step = this.has('shift') ? 0.1 : 1;
      this.model.setTempo(clamp(Math.round((this.model.song.bpm + delta * step) * 10) / 10, TEMPO_MIN, TEMPO_MAX));
      return;
    }
    if (id === 'encoder-master') {
      const m = this.extras.master;
      if (m) m.set(clamp(m.get() + (delta * fine) / SWEEP, 0, 1));
      return;
    }
    const i = encoderIndex(id);
    if (i === null) return;
    if (this.encMode === 'device') {
      const e = this.extras.engine(this.selectedTrack);
      const spec = this.deviceParam(i);
      if (!e || !spec) return;
      // A choice moves one option per six ticks; a number sweeps its range in SWEEP ticks.
      const per = spec.options ? Math.max(1, spec.options.length - 1) * 6 : SWEEP;
      const u = clamp(toUnit(spec, e.getParam(spec.id)) + (delta * fine) / per, 0, 1);
      e.setParam(spec.id, fit(spec, fromUnit(spec, u)));
      return;
    }
    const t = this.bank.track + i;
    if (t >= this.model.song.tracks.length) return;
    this.model.setVolume(t, clamp((this.model.volume[t] ?? 0.8) + (delta * fine) / SWEEP, 0, 1));
  }

  private strip(v: number): void {
    // Note mode: pitch bend, two semitones each way (the strip springs back to the middle). Session: the selected
    // track's level, absolute.
    if (this.padMode === 'note') { this.extras.engine(this.selectedTrack)?.pitchBend?.((v - 0.5) * 4); return; }
    this.model.setVolume(this.selectedTrack, clamp(v, 0, 1));
  }

  /* ---- what the display and LEDs show ---- */

  /** The 8 encoder labels for the display. */
  encoderLabels(): EncoderLabel[] {
    const out: EncoderLabel[] = [];
    for (let i = 0; i < 8; i++) {
      if (this.encMode === 'device') {
        const e = this.extras.engine(this.selectedTrack);
        const spec = this.deviceParam(i);
        if (!e || !spec) { out.push({ label: '', value: '', unit: 0 }); continue; }
        const v = e.getParam(spec.id);
        const value = spec.options ? spec.options[Math.round(v)] ?? String(v) : `${+v.toFixed(v >= 100 ? 0 : 2)}${spec.unit ? ` ${spec.unit}` : ''}`;
        out.push({ label: spec.label, value, unit: toUnit(spec, v) });
      } else {
        const t = this.bank.track + i;
        const tr = this.model.song.tracks[t];
        if (!tr) { out.push({ label: '', value: '', unit: 0 }); continue; }
        const v = this.model.volume[t] ?? 0.8;
        out.push({ label: 'Level', value: `${Math.round(v * 100)}%`, unit: v });
      }
    }
    return out;
  }

  isTouched(i: number): boolean { return this.touched.has(i); }

  /** Every LED, from senes's state. Queued clips pulse unless `reduceMotion`, which shows them steady white. */
  leds(reduceMotion: boolean): LedPicture {
    const pads = new Map<number, LedSpec>();
    const buttons = new Map<number, LedSpec>();
    const song = this.model.song;
    const v = this.model.view();
    if (this.padMode === 'session') {
      for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
          const t = this.bank.track + col, s = this.bank.scene + row;
          const pad = cellToPad(t, s, this.bank)!;
          const spec = clipLed(this.model, this.extras, v, t, s, reduceMotion);
          if (spec) pads.set(pad, spec);
        }
      }
    } else {
      const rgb = this.extras.trackRgb(this.selectedTrack);
      const held = new Set(this.sounding.values());
      for (let pad = 36; pad <= 99; pad++) {
        const n = padToNote(pad, this.layout);
        if (n === null) continue;
        if (held.has(n)) pads.set(pad, { rgb: GREEN, level: 'bright' });
        else pads.set(pad, padIsRoot(pad, this.layout) ? { rgb, level: 'bright' } : { rgb: WHITE, level: 'dim' });
      }
      // a note held on one pad lights its twin pad too
      for (const n of held) for (const p of padsForNote(n, this.layout)) pads.set(p, { rgb: GREEN, level: 'bright' });
    }
    // scene column
    PUSH2_SCENE_CCS.forEach((cc, i) => {
      const s = this.bank.scene + i;
      if (s >= song.scenes.length) return;
      const has = song.tracks.some((_, t) => !!song.slots[t]?.[s]);
      if (!has) return;
      const queued = v.tracks.some((x, t) => !!song.slots[t]?.[s] && typeof x.next === 'object' && x.next?.scene === s);
      const playing = v.tracks.some((x) => x.playing?.scene === s);
      buttons.set(cc, queued ? pulse(GREEN, reduceMotion) : playing ? { rgb: GREEN, level: 'bright' } : { rgb: WHITE, level: 'dim' });
    });
    // rows under and over the display
    PUSH2_LOWER_CCS.forEach((cc, i) => {
      const t = this.bank.track + i;
      if (t >= song.tracks.length) return;
      buttons.set(cc, { rgb: this.extras.trackRgb(t), level: t === this.selectedTrack ? 'bright' : 'dim' });
    });
    PUSH2_UPPER_CCS.forEach((cc, i) => {
      const t = this.bank.track + i;
      if (t >= song.tracks.length) return;
      buttons.set(cc, this.model.soloed[t] ? { rgb: [40, 120, 255], level: 'bright' } : this.model.muted[t] ? { rgb: WHITE, level: 'dim' } : { rgb: AMBER, level: 'bright' });
    });
    const B = PUSH2_BUTTONS;
    const on = (cc: number, lit: boolean, rgb: Rgb = WHITE) => buttons.set(cc, { rgb, level: lit ? 'bright' : 'dim' });
    on(B.play, this.model.running, GREEN);
    on(B.record, this.model.recording, RED);
    on(B.stopClip, this.has('stopClip'));
    on(B.session, this.padMode === 'session');
    on(B.note, this.padMode === 'note');
    on(B.mix, this.encMode === 'mix');
    on(B.device, this.encMode === 'device');
    on(B.shift, this.has('shift'));
    on(B.mute, this.has('mute'));
    on(B.solo, this.has('solo'));
    on(B.select, this.has('select'));
    on(B.tapTempo, false);
    if (this.padMode === 'note') { on(B.octaveUp, this.layout.octave < 8); on(B.octaveDown, this.layout.octave > 0); on(B.scale, false); }
    if (this.extras.metronome) on(B.metronome, this.extras.metronome.on());
    const T = song.tracks.length, S = song.scenes.length;
    if (this.bank.scene > 0) on(B.upArrow, true);
    if (this.bank.scene + 8 < S) on(B.downArrow, true);
    if (this.bank.track > 0) on(B.leftArrow, true);
    if (this.bank.track + 8 < T) on(B.rightArrow, true);
    if (this.encMode === 'device') { if (this.devicePage > 0) on(B.pageLeft, true); if (this.devicePage + 1 < this.devicePages()) on(B.pageRight, true); }
    return { pads, buttons };
  }
}

function pulse(rgb: Rgb, reduceMotion: boolean): LedSpec {
  return reduceMotion ? { rgb: WHITE, level: 'bright' } : { rgb, level: 'bright', anim: 'pulse', from: { rgb, level: 'dim' } };
}

/**
 * One clip pad: empty slots dark; a stopped clip dim in its track colour; queued pulsing between dim and bright (steady
 * white under Reduce Motion); playing bright; recording red.
 */
export function clipLed(model: SenesModel, extras: Pick<SenesExtras, 'trackRgb'>, v: ReturnType<SenesModel['view']>, t: number, s: number, reduceMotion: boolean): LedSpec | null {
  const song = model.song;
  if (t >= song.tracks.length || s >= song.scenes.length || !song.slots[t]?.[s]) return null;
  const rgb = extras.trackRgb(t);
  const tv = v.tracks[t];
  const playing = tv?.playing?.scene === s;
  const queued = !playing && typeof tv?.next === 'object' && tv?.next?.scene === s;
  if (queued) return pulse(rgb, reduceMotion);
  if (playing) return { rgb: model.recording ? RED : rgb, level: 'bright' };
  return { rgb, level: 'dim' };
}

function encoderIndex(id: string): number | null {
  const m = /^encoder-(\d)$/.exec(id);
  return m ? Number(m[1]) - 1 : null;
}

export { push2PadNote };
