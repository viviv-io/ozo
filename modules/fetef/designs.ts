// Designs waiting for a pick, from the records file the names agent keeps (designs-pending.json). Pure: the server
// reads the file and passes the JSON here; the HUD chip and fetef's empty view show the result. Lenient about the
// shape (a few key spellings), strict about order: blocking work first, then the oldest.

export interface Design { pass: string; title: string; project?: string; blocking: string | null; since: string; url: string; note?: string; priority?: number }

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Normalises the file's JSON into ordered designs. `inbox` builds a URL when an item has none. */
export function readDesigns(json: unknown, inbox: string): Design[] {
  const j = (json ?? {}) as Record<string, unknown>;
  const list = (Array.isArray(json) ? json : Array.isArray(j.items) ? j.items : Array.isArray(j.passes) ? j.passes : Array.isArray(j.pending) ? j.pending : []) as Record<string, unknown>[];
  const out: Design[] = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const pass = str(it.pass) ?? str(it.name) ?? str(it.id);
    if (!pass) continue;
    if (str(it.status) && !/^(pending|waiting|open|broken)$/i.test(str(it.status)!)) continue;
    const b = it.blocking ?? it.blocks;
    const blocking = b === true ? 'blocks other work' : str(b) ?? null;
    const url = str(it.url) ?? str(it.inboxUrl) ?? `${inbox.replace(/\/$/, '')}/p/${encodeURIComponent(pass)}/`;
    out.push({ pass, title: str(it.title) ?? pass, ...(str(it.project) ? { project: str(it.project) } : {}), blocking, since: str(it.since) ?? str(it.createdAt) ?? str(it.at) ?? str(it.edited) ?? '', url, ...(str(it.note) ? { note: str(it.note) } : {}), ...(typeof it.priority === 'number' ? { priority: it.priority } : {}) });
  }
  return orderDesigns(out);
}

/** Blocking first, then the file's own priority when it gives one, then the oldest (undated last in its group). */
export function orderDesigns(list: readonly Design[]): Design[] {
  const t = (d: Design) => { const n = Date.parse(d.since); return Number.isFinite(n) ? n : Infinity; };
  return [...list].sort((a, b) => Number(!!b.blocking) - Number(!!a.blocking) || ((a.priority ?? 1e9) - (b.priority ?? 1e9)) || t(a) - t(b) || a.pass.localeCompare(b.pass));
}
