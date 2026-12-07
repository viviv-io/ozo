// punup (code: mess): the rack, the 16 punch-in moves and the transitions, as data. The heart is nobon (fx/macro.ts):
// every move and every transition is a nobon macro over kerek slots, run by nobon's own hold, release, ramp and launch.
// The rack is nobon's stage (stageRack: hp, lp, tone, grit, crush, stop, echo, rev, cloud, verb, wide, so every stage
// macro and the moods transitions work unchanged) plus a tape lane in front, the grid pieces from core.ts, the rest of
// kerek's effects, and a safety tail (beleb tamer, compressor, limiter) at the end.
import type { EffectDef, ParamSpec } from '../fx/core';
import { effectByType } from '../fx/effects/index';
import { type MacroDef, STAGE_TRANSITIONS, type TransitionDef, opt, stageMacros, stageRack } from '../fx/macro';
import type { MotionKind } from '../kepek/motion';
import type { RackState, SlotState } from '../fx/rack';
import { type MessClock, gateDef, repeatDef, throwDef } from './core';

// ---------------------------------------------------------------------------------------------------------------
// Safety: feedback and drive ceilings. Applied to the param specs themselves, so nobon, CV and the UI all clamp the
// same way (fit() never lets a value past a spec's max).

export const CLAMPS: Readonly<Record<string, Readonly<Record<string, readonly [number, number]>>>> = {
  delay: { feedback: [0, 0.85] },
  bbd: { feedback: [0, 0.9] },
  cloud: { feedback: [0, 0.8] },
  reverse: { feedback: [0, 0.6] },
  multitap: { feedback: [0, 0.7] },
  phaser: { feedback: [-0.8, 0.8] },
  chorus: { feedback: [-0.6, 0.6] },
  reverb: { decay: [0.2, 12], freeze: [0, 0] },
  filter: { resonance: [0, 0.85], drive: [0, 12] },
  drivefilter: { resonance: [0, 0.85], drive: [0, 18] },
  drive: { drive: [0, 24] },
  distort: { drive: [0, 30] },
  fold: { drive: [0, 18] },
  chipcrush: { drive: [0, 12] },
  looper: { level: [0, 1], decay: [0, 1] },
};

export function clampDef(def: EffectDef, base = def.type): EffectDef {
  const c = CLAMPS[base];
  if (!c) return def;
  const params = def.params.map((p): ParamSpec => {
    const r = c[p.id];
    if (!r) return p;
    const min = Math.max(p.min, r[0]), max = Math.min(p.max, r[1]);
    return { ...p, min, max, default: Math.min(max, Math.max(min, p.default)) };
  });
  return { ...def, params };
}

/** Effect lookup for punup's rack: kerek's effects (clamped), the grid pieces and the throws. */
export function messLookup(clock: MessClock): (type: string) => EffectDef | undefined {
  const own = new Map<string, EffectDef>([['mess.repeat', repeatDef(clock)], ['mess.gate', gateDef(clock)]]);
  for (const t of ['delay', 'bbd', 'multitap', 'reverb', 'cloud']) {
    const inner = effectByType(t)!;
    own.set(`mess.throw.${t}`, clampDef(throwDef(inner), t));
  }
  return (type) => {
    const mine = own.get(type);
    if (mine) return mine;
    const d = effectByType(type);
    return d && clampDef(d);
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The rack

const slot = (id: string, type: string, params: Record<string, number> = {}, mix = 0): SlotState => ({ id, type, on: true, mix, params });

/** Every slot id, in order, so tests and the UI know the chain. */
export function messRack(): RackState {
  const L = (t: string) => effectByType(t);
  const stage = stageRack(effectByType).slots.map((s) => (s.id === 'rev' ? { ...s, params: { ...s.params, sync: 1, div: opt(L('reverse'), 'div', '1/4'), feedback: 0.2 } } : s));
  return {
    version: 1,
    slots: [
      // The tape lane: yoyoy, in front, so tape moves only touch the loop and everything after hears it.
      slot('tape', 'looper', { bars: 0, play: 1, monitor: 1, level: 0, wow: 0, flutter: 0, hiss: 0, decay: 1, age: 0, stopTime: 0.9 }, 1),
      // Grid pieces (carry their own dry, so mix 1).
      slot('rep', 'mess.repeat', {}, 1),
      slot('gate', 'mess.gate', {}, 1),
      // nobon's stage (unchanged ids, so stageMacros and the moods transitions run as they are).
      ...stage,
      // The rest of kerek, all at rest.
      slot('dlp', 'drivefilter', { model: opt(L('drivefilter'), 'model', 'Ladder'), cutoff: 18000, resonance: 0.2, drive: 0 }),
      slot('chip', 'chipcrush', { mode: opt(L('chipcrush'), 'mode', '8-bit'), rate: 48000 }),
      slot('fold', 'fold', { drive: 6 }),
      slot('dist', 'distort', { character: opt(L('distort'), 'character', 'Tape'), drive: 12 }),
      slot('phase', 'phaser', { depth: 0.8, rate: 0.3, feedback: 0.5 }),
      slot('chor', 'chorus', { depth: 0.6 }),
      slot('str', 'stretch', { mode: opt(L('stretch'), 'mode', 'WSOLA'), source: 0, speed: 1, pitch: 0 }),
      slot('room', 'room', { size: 0.4, decay: 0.9 }),
      slot('space', 'space', { distance: 6, room: 0.5 }),
      // Throws: fed while held, tails ring on (mix 1, own dry).
      slot('tD', 'mess.throw.delay', { sync: opt(L('delay'), 'sync', '1/8.'), feedback: 0.55, damp: 0.4, lowcut: 180, pingpong: 1 }, 1),
      slot('tB', 'mess.throw.bbd', { sync: opt(L('bbd'), 'sync', '1/4'), feedback: 0.6, age: 0.6 }, 1),
      slot('tM', 'mess.throw.multitap', { sync: 1, feedback: 0.4 }, 1),
      slot('tV', 'mess.throw.reverb', { decay: 5, predelay: 30, size: 1.4, damp: 0.5 }, 1),
      slot('tC', 'mess.throw.cloud', { feedback: 0.6, size: 0.8 }, 1),
      // Safety tail, always on: beleb tames the 3.5 kHz band a resonant sweep pokes, a gentle glue, then the limiter.
      slot('tame', 'beleb', { 'b6.on': 1, 'b6.dyn': 1, 'b6.thr': -24, 'b6.range': -6, 'b6.q': 1.2 }, 1),
      slot('comp', 'compressor', { threshold: -10, ratio: 2, attack: 15, release: 200 }, 1),
      slot('lim', 'limiter', { ceiling: -1, lookahead: 3, release: 80 }, 1),
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Moves: the punch-in row

export type Side = 'mix' | 'tape';
/**
 * What the XY pad moves for a move: a slot param no macro maps (a setting of the move, so nobon never writes it back),
 * from (x or y = 0) to (= 1) in the param's own units; or a centred macro (`macro`), set 0..1.
 */
export type PadAxis = { slot: string; param: string; from: number; to: number; label: [string, string] } | { macro: string; label: [string, string] };

export interface MoveDef {
  id: string;
  label: string;
  /** One line, plain words. */
  line: string;
  side: Side;
  /** KeyboardEvent.code, plus whether Shift is part of it. */
  code: string;
  shift?: boolean;
  /** Beats to reach full while held (0 = at once). */
  rise: number;
  /** Visual event kind on the motion bus; `stutter` sends one per repeat. */
  motion: MotionKind;
  stutter?: boolean;
  x?: PadAxis;
  y?: PadAxis;
  /** Settings put on the slot when the move is pressed (e.g. the triplet repeat's note). */
  press?: readonly { slot: string; param: string; value: number }[];
  macro: MacroDef;
}

const tape = (extra: MacroDef['mappings'] = []): MacroDef['mappings'] => [
  { slot: 'tape', param: 'catch', from: 0, to: 1, curve: 'step' },
  { slot: 'tape', param: 'monitor', from: 1, to: 0, curve: 'step' },
  { slot: 'tape', param: 'level', from: 0, to: 1, curve: 'step' },
  ...extra,
];

/** The 16 punch-ins. Keys: the number row (1 to =) for the first 12; Shift with 9, 0, - and = for the last four. */
export const MOVES: readonly MoveDef[] = [
  { id: 'repeat', label: 'Repeat', line: 'Beat repeat on the grid; the pad picks 1/4 to 1/32 and triplets', side: 'mix', code: 'Digit1', rise: 0, motion: 'intensity', stutter: true,
    x: { slot: 'rep', param: 'div', from: 0, to: 3, label: ['1/4', '1/32'] }, y: { slot: 'rep', param: 'decay', from: 0.4, to: 0, label: ['fading', 'held'] },
    press: [{ slot: 'rep', param: 'div', value: 1 }],
    macro: { id: 'm.repeat', label: 'Repeat', mappings: [{ slot: 'rep', param: 'amount', from: 0, to: 1 }] } },
  { id: 'triplet', label: 'Triplet', line: 'Repeat in triplets (1/8T); the pad goes from 1/4T to 1/16T', side: 'mix', code: 'Digit2', rise: 0, motion: 'intensity', stutter: true,
    x: { slot: 'rep', param: 'div', from: 4, to: 6, label: ['1/4T', '1/16T'] },
    press: [{ slot: 'rep', param: 'div', value: 5 }],
    macro: { id: 'm.triplet', label: 'Triplet', mappings: [{ slot: 'rep', param: 'amount', from: 0, to: 1 }] } },
  { id: 'low', label: 'Low sweep', line: 'Ladder low-pass sweeps down over a bar while held, resonance up', side: 'mix', code: 'Digit3', rise: 4, motion: 'colour',
    y: { slot: 'dlp', param: 'resonance', from: 0.2, to: 0.8, label: ['soft', 'peaky'] },
    macro: { id: 'm.low', label: 'Low sweep', mappings: [
      { slot: 'dlp', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'dlp', param: 'cutoff', from: 20000, to: 160, curve: 'exp' },
      { slot: 'wide', param: 'width', from: 1, to: 0.6 }] } },
  { id: 'high', label: 'High sweep', line: 'High-pass climbs over a bar while held, with a phaser on top', side: 'mix', code: 'Digit4', rise: 4, motion: 'colour',
    y: { slot: 'hp', param: 'resonance', from: 0.1, to: 0.7, label: ['soft', 'peaky'] },
    macro: { id: 'm.high', label: 'High sweep', mappings: [
      { slot: 'hp', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'hp', param: 'cutoff', from: 20, to: 4000, curve: 'exp' },
      { slot: 'phase', param: '$mix', from: 0, to: 0.4 }] } },
  { id: 'echo', label: 'Echo throw', line: 'Throws into a dotted-eighth delay; the echoes ring on after you let go', side: 'mix', code: 'Digit5', rise: 0, motion: 'shape',
    y: { slot: 'tD', param: 'feedback', from: 0.3, to: 0.85, label: ['short', 'long'] },
    macro: { id: 'm.echo', label: 'Echo throw', mappings: [{ slot: 'tD', param: 'send', from: 0, to: 1, curve: 'step' }, { slot: 'tM', param: 'send', from: 0, to: 0.3 }] } },
  { id: 'verb', label: 'Verb throw', line: 'Throws into a big reverb; the tail stays after release', side: 'mix', code: 'Digit6', rise: 0, motion: 'scene',
    y: { slot: 'tV', param: 'decay', from: 2, to: 10, label: ['room', 'hall'] },
    macro: { id: 'm.verb', label: 'Verb throw', mappings: [{ slot: 'tV', param: 'send', from: 0, to: 1, curve: 'step' }, { slot: 'room', param: '$mix', from: 0, to: 0.25 }] } },
  { id: 'reverse', label: 'Reverse', line: 'Reverse slices on the quarter note', side: 'mix', code: 'Digit7', rise: 0, motion: 'shape',
    x: { slot: 'rev', param: 'div', from: 8, to: 2, label: ['1/4', '1/16'] },
    macro: { id: 'm.reverse', label: 'Reverse', mappings: [{ slot: 'rev', param: '$mix', from: 0, to: 1, curve: 'step' }] } },
  { id: 'gate', label: 'Gate', line: 'Chops on the 1/16 grid; the pad picks the note and how open', side: 'mix', code: 'Digit8', rise: 0, motion: 'intensity', stutter: true,
    x: { slot: 'gate', param: 'div', from: 0, to: 3, label: ['1/4', '1/32'] }, y: { slot: 'gate', param: 'duty', from: 0.2, to: 0.8, label: ['tight', 'open'] },
    macro: { id: 'm.gate', label: 'Gate', mappings: [{ slot: 'gate', param: 'depth', from: 0, to: 1, curve: 'step' }] } },
  { id: 'crush', label: 'Crush', line: 'Bits and rate fall, chip crunch underneath', side: 'mix', code: 'Digit9', rise: 0, motion: 'colour',
    y: { slot: 'crush', param: 'jitter', from: 0, to: 0.8, label: ['steady', 'jittery'] },
    macro: { id: 'm.crush', label: 'Crush', mappings: [
      { slot: 'crush', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'crush', param: 'bits', from: 16, to: 5, curve: 'exp' },
      { slot: 'crush', param: 'rate', from: 48000, to: 7000, curve: 'exp' }, { slot: 'chip', param: '$mix', from: 0, to: 0.4 }] } },
  { id: 'wash', label: 'Wash', line: 'Into reverb, cloud and chorus, then back to dry when you let go', side: 'mix', code: 'Digit0', rise: 2, motion: 'scene',
    macro: { id: 'm.wash', label: 'Wash', mappings: [
      { slot: 'tV', param: 'send', from: 0, to: 1 }, { slot: 'tC', param: 'send', from: 0, to: 0.8 }, { slot: 'tV', param: 'duck', from: 0, to: 0.7, curve: 'log' },
      { slot: 'lp', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'lp', param: 'cutoff', from: 20000, to: 3000 },
      { slot: 'chor', param: '$mix', from: 0, to: 0.5 }, { slot: 'space', param: '$mix', from: 0, to: 0.4 }, { slot: 'wide', param: 'width', from: 1, to: 1.6 }] } },
  // The tape lane (the right of the row): yoyoy catches the last bar on the press and plays it back changed.
  { id: 'loop', label: 'Loop', line: 'Catches the last bar and loops it', side: 'tape', code: 'Minus', rise: 0, motion: 'shape',
    macro: { id: 'm.loop', label: 'Loop', mappings: tape() } },
  { id: 'stop', label: 'Tape stop', line: 'The tape slows to a stop; back to live on release', side: 'tape', code: 'Equal', rise: 0, motion: 'intensity',
    macro: { id: 'm.stop', label: 'Tape stop', mappings: tape([{ slot: 'tape', param: 'stop', from: 0, to: 1, curve: 'step' }]) } },
  { id: 'spin', label: 'Spin back', line: 'Rewinds the last bar like a hand on the platter', side: 'tape', code: 'Digit9', shift: true, rise: 0, motion: 'shape',
    macro: { id: 'm.spin', label: 'Spin back', mappings: tape([{ slot: 'tape', param: 'speed', from: 1, to: -2, curve: 'step' }]) } },
  { id: 'half', label: 'Half', line: 'The loop at half speed, an octave down', side: 'tape', code: 'Digit0', shift: true, rise: 0, motion: 'intensity',
    macro: { id: 'm.half', label: 'Half', mappings: tape([{ slot: 'tape', param: 'half', from: 0, to: 1, curve: 'step' }]) } },
  { id: 'tapeRev', label: 'Tape rev', line: 'The loop plays backwards', side: 'tape', code: 'Minus', shift: true, rise: 0, motion: 'shape',
    macro: { id: 'm.tapeRev', label: 'Tape rev', mappings: tape([{ slot: 'tape', param: 'reverse', from: 0, to: 1, curve: 'step' }]) } },
  { id: 'scrub', label: 'Scrub', line: 'Scratch through the loop with the pad; speed nudges on the pad\'s height', side: 'tape', code: 'Equal', shift: true, rise: 0, motion: 'shape',
    x: { slot: 'tape', param: 'scrub', from: 0, to: 1, label: ['start', 'end'] }, y: { macro: 'p.nudge', label: ['slower', 'faster'] },
    macro: { id: 'm.scrub', label: 'Scrub', mappings: tape([{ slot: 'tape', param: 'scrubOn', from: 0, to: 1, curve: 'step' }]) } },
];
export const moveById = (id: string): MoveDef | undefined => MOVES.find((m) => m.id === id);
export const MOVE_IDS = MOVES.map((m) => m.id);

/** The key shown on a pad: "1" … "=", or "⇧9". */
export function keyLabel(m: MoveDef): string {
  const base = m.code.startsWith('Digit') ? m.code.slice(5) : m.code === 'Minus' ? '-' : m.code === 'Equal' ? '=' : m.code;
  return (m.shift ? '⇧' : '') + base;
}
/** The move a key press holds, by physical key (layout independent), or undefined. */
export const moveForKey = (code: string, shift: boolean): MoveDef | undefined => MOVES.find((m) => m.code === code && !!m.shift === shift);

/** MIDI: pads from note 36 (C1) up, one per move, like a drum rack; tikit lanes play them the same way. */
export const NOTE_BASE = 36;
export const moveForNote = (note: number): MoveDef | undefined => MOVES[note - NOTE_BASE];

// ---------------------------------------------------------------------------------------------------------------
// Transitions: nobon's (from moods.json) plus punup's own, each a macro over the same rack.

/**
 * The tape's speed nudge, centred (rest 0.5 = normal speed, 0 = 6% slow, 1 = 6% fast). It is defined first among the
 * macros, so nobon's sum starts from it and the other speed moves (spin back) add on top.
 */
export const NUDGE: MacroDef = { id: 'p.nudge', label: 'Speed nudge', rest: 0.5, mappings: [{ slot: 'tape', param: 'speed', from: 0.94, to: 1.06 }] };

const NEW_MACROS: MacroDef[] = [
  { id: 'x.slam', label: 'Drop slam', mappings: [
    { slot: 'hp', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'hp', param: 'cutoff', from: 20, to: 2500, curve: 'exp' },
    { slot: 'gate', param: 'depth', from: 0, to: 0.85, curve: 'late' }, { slot: 'tM', param: 'send', from: 0, to: 0.6 },
    { slot: 'wide', param: 'width', from: 1, to: 1.6 }, { slot: 'dist', param: '$mix', from: 0, to: 0.5, curve: 'late' }] },
  { id: 'x.breakdown', label: 'Breakdown', mappings: [
    { slot: 'lp', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'lp', param: 'cutoff', from: 20000, to: 700, curve: 'scurve' },
    { slot: 'verb', param: '$mix', from: 0, to: 0.35 }, { slot: 'wide', param: 'width', from: 1, to: 0.5 },
    { slot: 'phase', param: '$mix', from: 0, to: 0.5 }, { slot: 'str', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'str', param: 'pitch', from: 0, to: -5 }] },
  { id: 'x.glitch', label: 'Glitch out', mappings: [
    { slot: 'stop', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'stop', param: 'chance', from: 0, to: 1 },
    { slot: 'crush', param: '$mix', from: 0, to: 0.6 }, { slot: 'fold', param: '$mix', from: 0, to: 0.4, curve: 'late' },
    { slot: 'tB', param: 'send', from: 0, to: 0.5, curve: 'late' }] },
  { id: 'x.silence', label: 'Into silence', mappings: [
    { slot: 'lp', param: '$mix', from: 0, to: 1, curve: 'step' }, { slot: 'lp', param: 'cutoff', from: 20000, to: 40, curve: 'exp' },
    { slot: 'verb', param: '$mix', from: 0, to: 0.3 }] },
];

/**
 * The transition presets (owner's list, 6 Dec 2026): build-up/riser, drop slam, washout, breakdown, tape-down, glitch-out
 * and a sweep into silence and back. Riser, washout and tape stop are nobon's own (moods.json); the rest are new macros.
 * Default bars are the moods ones where they exist.
 */
export const MESS_TRANSITIONS: readonly TransitionDef[] = [
  STAGE_TRANSITIONS.find((t) => t.id === 'riser')!,
  { id: 'drop-slam', name: 'Drop slam', line: 'Lifts, chops and widens, then slams back on the downbeat.', macro: 'x.slam', bars: 4, shape: 'exp', release: 'snap' },
  STAGE_TRANSITIONS.find((t) => t.id === 'washout')!,
  { id: 'breakdown', name: 'Breakdown', line: 'Closes down, darker and narrower, a little lower; comes back over a bar.', macro: 'x.breakdown', bars: 8, shape: 'scurve', release: 'return' },
  { ...STAGE_TRANSITIONS.find((t) => t.id === 'tape-stop')!, name: 'Tape down' },
  { id: 'glitch-out', name: 'Glitch out', line: 'Breaks into repeats, drops and crunch, then snaps back.', macro: 'x.glitch', bars: 2, shape: 'exp', release: 'snap' },
  { id: 'silence', name: 'Into silence and back', line: 'Sweeps down to nothing and opens up again over the bars.', macro: 'x.silence', bars: 4, shape: 'bell', release: 'snap' },
  ...STAGE_TRANSITIONS.filter((t) => ['filter-drop', 'crush-out', 'space-out', 'reverse-swell', 'drop-in'].includes(t.id)),
];
export const BAR_CHOICES = [1, 2, 4, 8, 16] as const;
export const transitionOf = (id: string): TransitionDef | undefined => MESS_TRANSITIONS.find((t) => t.id === id);

/** Every macro punup's nobon knows: the stage's, the moves', the new transitions'. */
export function messMacros(): MacroDef[] {
  return [NUDGE, ...stageMacros(), ...MOVES.map((m) => m.macro), ...NEW_MACROS];
}

/** Stutter rate in Hz for the visuals (the moves' default notes): repeat 1/8, triplet 1/8T, gate 1/16. */
export function REPEAT_RATE(move: string, bpm: number): number {
  const beats = ({ repeat: 0.5, triplet: 1 / 3, gate: 0.25 } as Record<string, number>)[move] ?? 0.25;
  return bpm / 60 / beats;
}
