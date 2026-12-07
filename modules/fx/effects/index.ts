// Every effect kerek (the shared FX rack) knows, by type, in the order a picker shows them. Saved racks refer to
// effects by `type`, so never rename one. Families: tone and dynamics (rezer, beleb), drive and crush (kuruk, fuzuf),
// modulation, time and space (nubun, wobow), utility, tape and stretch (yoyoy, dilid), retro and lofi (yesey).
import type { EffectDef } from '../core';
import { ANALOGFILTER } from './analogfilter';
import { BBD } from './bbd';
import { CHIPCRUSH } from './chipcrush';
import { CHORUS } from './chorus';
import { CLOUD } from './cloud';
import { CRUSH } from './crush';
import { DELAY } from './delay';
import { DISTORT } from './distort';
import { DRIVE } from './drive';
import { DRIVEFILTER } from './drivefilter';
import { COMPRESSOR, LIMITER } from './dynamics';
import { BELEB_EFFECT } from '../../eq/kerek';
import { EQ } from './eq';
import { FILTER } from './filter';
import { FOLD } from './fold';
import { GLITCH } from './glitch';
import { LOOPER } from './looper';
import { MULTITAP } from './multitap';
import { PHASER } from './phaser';
import { PLACER } from './placer';
import { REVERB } from './reverb';
import { RETRO } from './retro';
import { REVERSE } from './reverse';
import { ROOM } from './room';
import { SPACE } from './space';
import { STRETCH } from './stretch';
import { WIDTH } from './width';

export interface EffectFamily { id: string; label: string; types: readonly string[] }

export const FAMILIES: readonly EffectFamily[] = [
  { id: 'tone', label: 'Tone and dynamics', types: ['filter', 'analogfilter', 'eq', 'beleb', 'compressor', 'limiter'] },
  { id: 'drive', label: 'Drive and crush', types: ['drive', 'distort', 'drivefilter', 'fold', 'crush', 'chipcrush', 'glitch'] },
  { id: 'mod', label: 'Modulation', types: ['chorus', 'phaser'] },
  { id: 'time', label: 'Delay', types: ['delay', 'bbd', 'multitap', 'cloud', 'reverse'] },
  { id: 'space', label: 'Space', types: ['reverb', 'room', 'placer', 'space', 'width'] },
  { id: 'tape', label: 'Tape and stretch', types: ['looper', 'stretch'] },
  { id: 'retro', label: 'Retro and lofi', types: ['retro'] },
];

export const EFFECTS: readonly EffectDef[] = [
  FILTER, ANALOGFILTER, EQ, BELEB_EFFECT, COMPRESSOR, LIMITER,
  DRIVE, DISTORT, DRIVEFILTER, FOLD, CRUSH, CHIPCRUSH, GLITCH,
  CHORUS, PHASER,
  DELAY, BBD, MULTITAP, CLOUD, REVERSE,
  REVERB, ROOM, PLACER, SPACE, WIDTH,
  LOOPER, STRETCH,
  RETRO,
];

const BY_TYPE = new Map(EFFECTS.map((e) => [e.type, e]));
export const effectByType = (type: string): EffectDef | undefined => BY_TYPE.get(type);
