// The hub's own small state (what you have listened to, Holo looks): ./data/state.json, kept out of Git.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { APP } from './index';

const STATE = join(APP, 'data', 'state.json');
export interface HubState { listened: Record<string, number>; holo?: unknown }
export function state(): HubState { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return { listened: {} }; } }
export function saveState(s: HubState) { mkdirSync(dirname(STATE), { recursive: true }); writeFileSync(STATE, JSON.stringify(s)); }
export function markListened(path: string) { const s = state(); s.listened[path] = Date.now(); saveState(s); }
