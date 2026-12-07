// The command and shortcut registry, the portable core: no React, no ozo imports (chords come from maia-ui's keys).
// Every command has an id, a label, a scope and, optionally, keys and a run function. Scopes say where a command
// lives: 'global', 'page:<path>', 'engine', 'tracker', 'playground' or any string the app uses. The app says which
// scopes are active (setScopes); a key press runs the narrowest active command bound to it.
//
// Commands whose keys a page already handles in its own listener are registered with `external: true`: they are
// listed in the palette and cheat sheets and take part in conflict checks, but the registry never runs them and
// steps aside when their chord is pressed. That is how existing page handlers join without being rewritten.
//
// Rebinding is per machine: overrides go to a Storage (localStorage in the browser) as { id: chords | null }.
import { chordFromEvent, isMacLike, normalizeChord, type KeyEventLike } from 'maia-ui';

export type Scope = string;
export interface CommandDef {
  id: string;
  label: string;
  /** One line on what it does, in plain words (shown in the palette and the cheat sheets). */
  description?: string;
  scope: Scope;
  /** Which page it belongs to, by route path, when the scope is wider than one page (an engine's commands). */
  page?: string;
  /** Default chords, e.g. ['Mod+Shift+.']. Spelled any way parseChord reads. */
  keys?: readonly string[];
  /** Group in the palette and sheets ("View", "Help", "Transport"). */
  group?: string;
  keywords?: readonly string[];
  run?: () => void;
  /** False hides it from the palette and skips it on a key press. */
  enabled?: () => boolean;
  /** The page's own listener handles the keys: listed and checked, never run here. */
  external?: boolean;
  /** Run even while typing in a field (default: only chords with Mod, Ctrl or Alt do). */
  inInputs?: boolean;
  /** Fixed keys (note keys, arrows inside a grid): not offered for rebinding. */
  fixed?: boolean;
}

export interface Conflict { chord: string; a: string; b: string; kind: 'clash' | 'shadow' | 'reserved'; reason: string }
export interface Storage { load(): Record<string, string[] | null>; save(v: Record<string, string[] | null>): void }
export interface Reserved { chord: string; by: string }
export interface KeyPress extends KeyEventLike { repeat?: boolean; target?: unknown; defaultPrevented?: boolean; preventDefault?: () => void }

export const memoryStorage = (init: Record<string, string[] | null> = {}): Storage => {
  let v = { ...init };
  return { load: () => ({ ...v }), save: (n) => { v = { ...n }; } };
};
export const localStorageAt = (key: string): Storage => ({
  load: () => { try { return JSON.parse(localStorage.getItem(key) ?? '{}'); } catch { return {}; } },
  save: (v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode: keep in memory */ } },
});

const norm = (k: string): string | null => { try { return normalizeChord(k); } catch { return null; } };
const hasModifier = (chord: string) => /^(Mod|Ctrl|Alt|Meta)\+/.test(chord) || /\+(Mod|Ctrl|Alt|Meta)\+/.test(chord) || /^F\d+$/.test(chord.split('+').pop()!);
const isGlobal = (s: Scope) => s === 'global';
/** Two scopes can be live together when they are the same or one is global. */
export const scopesOverlap = (a: Scope, b: Scope) => a === b || isGlobal(a) || isGlobal(b);

const isTyping = (t: unknown): boolean => {
  const el = t as { tagName?: string; isContentEditable?: boolean; closest?: (s: string) => unknown } | null;
  if (!el || typeof el !== 'object') return false;
  if (el.isContentEditable) return true;
  if (el.tagName && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
  return !!el.closest?.('[contenteditable="true"], [data-keys-own]');
};

export interface SearchHit { cmd: CommandDef; keys: string[]; score: number }

export function createRegistry(opts: { storage?: Storage; mac?: boolean; reserved?: readonly Reserved[]; keyboardScopes?: readonly Scope[] } = {}) {
  const storage = opts.storage ?? memoryStorage();
  const reserved = (opts.reserved ?? []).map((r) => ({ chord: norm(r.chord)!, by: r.by })).filter((r) => r.chord);
  const keyboardScopes = new Set(opts.keyboardScopes ?? []);
  const cmds = new Map<string, CommandDef>();
  let overrides = storage.load();
  let active: Scope[] = ['global'];
  const subs = new Set<() => void>();
  let version = 0;
  const changed = () => { version++; for (const f of subs) f(); };
  const mac = () => opts.mac ?? isMacLike();

  const keysOf = (id: string): string[] => {
    const c = cmds.get(id);
    if (!c) return [];
    const o = Object.prototype.hasOwnProperty.call(overrides, id) ? overrides[id] : undefined;
    const list = o === undefined ? c.keys ?? [] : o ?? [];
    return list.map(norm).filter((k): k is string => !!k);
  };

  /** Clashes a chord would have in a scope (excluding one command, the one being rebound). */
  function check(chord: string, scope: Scope, except?: string): Conflict[] {
    const k = norm(chord);
    if (!k) return [{ chord, a: except ?? '', b: '', kind: 'clash', reason: `"${chord}" is not a key chord` }];
    const out: Conflict[] = [];
    for (const r of reserved) if (r.chord === k) out.push({ chord: k, a: except ?? '', b: 'reserved', kind: 'reserved', reason: `${r.by} uses it` });
    for (const c of cmds.values()) {
      if (c.id === except || !scopesOverlap(c.scope, scope) || !keysOf(c.id).includes(k)) continue;
      const same = c.scope === scope;
      out.push({ chord: k, a: except ?? '', b: c.id, kind: same ? 'clash' : 'shadow', reason: same ? `${c.label} already uses it here` : `${c.label} (${c.scope}) uses it too; the narrower scope wins there` });
    }
    return out;
  }

  /** Every conflict among the registered commands (each pair once) and with reserved chords. */
  function conflicts(): Conflict[] {
    const out: Conflict[] = [];
    const list = [...cmds.values()];
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (const k of keysOf(a.id)) {
        for (const r of reserved) if (r.chord === k) out.push({ chord: k, a: a.id, b: 'reserved', kind: 'reserved', reason: `${r.by} uses it` });
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          if (!scopesOverlap(a.scope, b.scope) || !keysOf(b.id).includes(k)) continue;
          out.push({ chord: k, a: a.id, b: b.id, kind: a.scope === b.scope ? 'clash' : 'shadow', reason: `${a.label} and ${b.label}` });
        }
      }
    }
    return out;
  }

  const isActive = (s: Scope) => active.includes(s);
  /** The command a chord runs now: active scopes only, the narrowest first (global last); null when none. */
  function resolve(chord: string): CommandDef | null {
    const k = norm(chord);
    if (!k) return null;
    const hits = [...cmds.values()].filter((c) => isActive(c.scope) && keysOf(c.id).includes(k) && (c.enabled?.() ?? true));
    hits.sort((a, b) => Number(isGlobal(a.scope)) - Number(isGlobal(b.scope)) || active.indexOf(b.scope) - active.indexOf(a.scope));
    return hits[0] ?? null;
  }

  /** Handle a key press. True when a command ran (the event's default is then prevented). */
  function handle(e: KeyPress): boolean {
    if (e.defaultPrevented) return false;
    const chord = chordFromEvent(e, mac());
    if (!chord) return false;
    const c = resolve(chord);
    if (!c || c.external || !c.run) return false;
    if (e.repeat) return false;
    const modded = hasModifier(chord);
    if (!modded && !c.inInputs && isTyping(e.target)) return false;
    // A page that plays notes owns its bare keys: a global command on a bare key steps aside there.
    if (!modded && isGlobal(c.scope) && active.some((s) => keyboardScopes.has(s))) return false;
    e.preventDefault?.();
    c.run();
    return true;
  }

  function search(q: string, o: { all?: boolean } = {}): SearchHit[] {
    const t = q.trim().toLowerCase();
    const out: SearchHit[] = [];
    for (const c of cmds.values()) {
      if (!o.all && !(c.enabled?.() ?? true)) continue;
      const keys = keysOf(c.id);
      if (!t) { out.push({ cmd: c, keys, score: (isActive(c.scope) ? 0 : 50) + (c.run && !c.external ? 0 : 5) }); continue; }
      const label = c.label.toLowerCase();
      let score = -1;
      if (label.startsWith(t)) score = 0;
      else if (label.split(/[\s/-]+/).some((w) => w.startsWith(t))) score = 1;
      else if (label.includes(t)) score = 2;
      else {
        let j = 0, first = -1, last = -1;
        for (let i = 0; i < label.length && j < t.length; i++) if (label[i] === t[j]) { if (first < 0) first = i; last = i; j++; }
        if (j === t.length) score = 3 + (last - first + 1 - t.length) / 4;
        else if ([c.description, c.group, ...(c.keywords ?? []), c.scope].some((x) => x?.toLowerCase().includes(t))) score = 12;
        else if (keys.some((k) => k.toLowerCase() === t || k.toLowerCase().endsWith(`+${t}`))) score = 14;
      }
      if (score < 0) continue;
      out.push({ cmd: c, keys, score: score + (isActive(c.scope) ? 0 : 20) });
    }
    return out.sort((a, b) => a.score - b.score || a.cmd.label.localeCompare(b.cmd.label));
  }

  return {
    register(defs: CommandDef | readonly CommandDef[]): () => void {
      const list = Array.isArray(defs) ? defs : [defs as CommandDef];
      for (const d of list) cmds.set(d.id, d);
      changed();
      return () => { for (const d of list) if (cmds.get(d.id) === d) cmds.delete(d.id); changed(); };
    },
    get: (id: string) => cmds.get(id),
    list: (filter?: (c: CommandDef) => boolean) => [...cmds.values()].filter(filter ?? (() => true)),
    keysOf,
    /** Set a command's chords (null or [] unbinds it). Returns the conflicts the new chords have; they are kept anyway
     *  unless `strict` (then a clash or reserved chord refuses the change and nothing is saved). */
    rebind(id: string, keys: readonly string[] | null, strict = false): Conflict[] {
      const c = cmds.get(id);
      if (!c) return [{ chord: '', a: id, b: '', kind: 'clash', reason: 'no such command' }];
      if (c.fixed) return [{ chord: '', a: id, b: '', kind: 'clash', reason: `${c.label} has fixed keys` }];
      const ks = (keys ?? []).map((k) => norm(k) ?? k);
      const found = ks.flatMap((k) => check(k, c.scope, id));
      if (strict && found.some((f) => f.kind !== 'shadow')) return found;
      overrides = { ...overrides, [id]: ks.filter((k) => norm(k)) };
      storage.save(overrides);
      changed();
      return found;
    },
    reset(id: string) { const { [id]: _, ...rest } = overrides; overrides = rest; storage.save(overrides); changed(); },
    resetAll() { overrides = {}; storage.save(overrides); changed(); },
    overridden: (id: string) => Object.prototype.hasOwnProperty.call(overrides, id),
    check, conflicts, resolve, handle, search,
    setScopes(s: readonly Scope[]) { const next = ['global', ...s.filter((x) => x !== 'global')]; if (next.join('|') !== active.join('|')) { active = next; changed(); } },
    scopes: () => [...active],
    run(id: string): boolean { const c = cmds.get(id); if (!c?.run || c.external || !(c.enabled?.() ?? true)) return false; c.run(); return true; },
    subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
    version: () => version,
  };
}
export type Registry = ReturnType<typeof createRegistry>;
