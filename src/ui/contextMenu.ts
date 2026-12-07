// Right-click menus: what any element adds to the one menu a right-click opens. Pure (no DOM rendering, no app imports).
// ozo's own right-click model. An element's onContextMenu calls addContext(e, section); the event keeps
// bubbling, so every element between the one clicked and the page adds its own sections (closest first). The host
// (ContextMenuHost) listens at the document, last, and opens one menu.
import type { ReactNode } from 'react';

export interface ContextItem {
  id: string;
  label: string;
  icon?: ReactNode;
  sub?: string;
  hint?: string;
  keywords?: string[];
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  run: () => void;
}
export interface ContextSection { title?: string; items: ContextItem[] }

type EventLike = Event | { nativeEvent: Event };
const collected = new WeakMap<Event, ContextSection[]>();
const labels = new WeakMap<Event, string[]>();
const native = (e: EventLike): Event => ('nativeEvent' in e ? e.nativeEvent : e);

export function addContext(e: EventLike, sections: ContextSection | ContextSection[], scope?: string): void {
  const ev = native(e);
  const list = collected.get(ev) ?? [];
  for (const s of Array.isArray(sections) ? sections : [sections]) if (s.items.length) list.push(s);
  collected.set(ev, list);
  if (scope) labels.set(ev, [...(labels.get(ev) ?? []), scope]);
  ev.preventDefault();
}
export const contextOf = (e: Event): ContextSection[] => collected.get(e) ?? [];
export const scopesOf = (e: Event): string[] => labels.get(e) ?? [];

/** Props for an element that brings its own menu. Built only when right-clicked. */
export function contextProps(build: () => ContextSection | ContextSection[], scope?: string | (() => string)) {
  return { onContextMenu: (e: { nativeEvent: Event }) => addContext(e, build(), typeof scope === 'function' ? scope() : scope) };
}

/** Fuzzy: the letters of q in order inside text; returns their positions or null. */
export function fuzzyMatch(q: string, text: string): number[] | null {
  const a = q.toLowerCase().replace(/\s+/g, ''), b = text.toLowerCase(), at: number[] = [];
  let j = 0;
  for (let i = 0; i < b.length && j < a.length; i++) if (b[i] === a[j]) { at.push(i); j++; }
  return j === a.length ? at : null;
}
/** Lower is better: where the match starts plus the gaps between letters. */
export const fuzzyScore = (m: number[]) => (m.length ? m[0] + (m[m.length - 1] - m[0] + 1 - m.length) : 0);

export interface ContextHit { item: ContextItem; from: string; score: number }
export function rankContext(q: string, pools: Array<{ from: string; items: ContextItem[] }>, limit = 8): ContextHit[] {
  const text = q.trim();
  if (!text) return [];
  const hits: ContextHit[] = [];
  const seen = new Set<string>();
  pools.forEach((pool, p) => {
    for (const item of pool.items) {
      if (item.disabled || seen.has(item.label.toLowerCase())) continue;
      const low = text.toLowerCase();
      const m = fuzzyMatch(text, item.label);
      const t = m?.length && (item.label.toLowerCase().includes(low) || m[m.length - 1] - m[0] + 1 <= Math.ceil(low.replace(/\s/g, '').length * 2.5)) ? m : null;
      const k = t ? false : (item.keywords ?? []).some((w) => w.toLowerCase().includes(low));
      if (!t && !k) continue;
      const base = t ? fuzzyScore(t) + (item.label.toLowerCase().includes(low) ? 0 : 6) : 40;
      seen.add(item.label.toLowerCase());
      hits.push({ item, from: pool.from, score: base + p * 4 });
    }
  });
  return hits.sort((a, b) => a.score - b.score).slice(0, limit);
}

export function wantsNativeMenu(t: { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown } | null): boolean {
  if (!t) return true;
  if (t.isContentEditable) return true;
  if (t.tagName && /^(INPUT|TEXTAREA|SELECT|IFRAME|VIDEO)$/.test(t.tagName)) return true;
  return !!t.closest?.('[data-native-menu]');
}
