// Undo and redo for Create: every change keeps the song it replaced. Slider drags on one control merge into one step.

export interface History<T> { past: T[]; present: T; future: T[]; lastKey: string; lastAt: number }

export const start = <T>(present: T): History<T> => ({ past: [], present, future: [], lastKey: '', lastAt: 0 });

/** Records `next`. Changes with the same `key` within `mergeMs` of each other become one undo step. */
export function commit<T>(h: History<T>, next: T, key = '', now = Date.now(), mergeMs = 700, limit = 200): History<T> {
  if (next === h.present) return h;
  const merge = key !== '' && key === h.lastKey && now - h.lastAt < mergeMs;
  return { past: merge ? h.past : [...h.past, h.present].slice(-limit), present: next, future: [], lastKey: key, lastAt: now };
}
export const undo = <T>(h: History<T>): History<T> =>
  h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], lastKey: '', lastAt: 0 } : h;
export const redo = <T>(h: History<T>): History<T> =>
  h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), lastKey: '', lastAt: 0 } : h;
