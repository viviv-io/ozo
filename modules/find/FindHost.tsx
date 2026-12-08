// ⌘F find-in-page for starfield (the Mac, iPhone and iPad apps' WKWebView has no find of its own). maia-ui's FindBar
// draws it; its engine finds and highlights every match in the visible page, including cards that are collapsed
// (they open when you land on a match). Return and ⇧Return step, Esc closes. When nothing matches, the bar offers
// the same words in fetef (⌘K), which reaches the places that are not on this page.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FindBar, PillButton, chordFromEvent, createFindInPage, isMacLike, setFinding, stepIndex } from 'maia-ui';
import { fetef } from '../fetef/store';

/** The chord that opens it (Mod = ⌘ on the Mac, Ctrl elsewhere). */
export const FIND_CHORD = 'Mod+f';
export const isFindKey = (e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }, mac = isMacLike()): boolean =>
  chordFromEvent(e, mac) === FIND_CHORD;

export function FindHost() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [total, setTotal] = useState(0);
  const [index, setIndex] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const at = useRef(0);
  const engine = useMemo(() => createFindInPage(), []);

  const run = useCallback((query: string, keep = 0, jump = true) => {
    const n = engine.search(query, keep);
    const i = Math.min(keep, Math.max(n - 1, 0));
    setTotal(n); setIndex(i); at.current = i;
    if (n && jump) engine.go(i);
  }, [engine]);

  // ⌘F opens (or refocuses, taking the selected words as the query), Esc in the field closes.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!isFindKey(e)) return;
      e.preventDefault();
      const sel = window.getSelection?.()?.toString().trim() ?? '';
      if (sel && sel.length < 80 && !sel.includes('\n')) setQ(sel);
      setOpen(true);
      requestAnimationFrame(() => { field.current?.focus(); field.current?.select(); });
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);

  // Closed cards keep their text in the page while the bar is open; the page is searched again as it settles.
  useEffect(() => { setFinding(open); if (!open) { engine.clear(); setTotal(0); } return () => setFinding(false); }, [open, engine]);
  useEffect(() => {
    if (!open) return;
    const h = setTimeout(() => run(q, 0), 90);
    return () => clearTimeout(h);
  }, [q, open, run]);
  useEffect(() => {
    if (!open) return;
    let t = 0;
    const mo = new MutationObserver((muts) => {
      if (muts.every((m) => (m.target as Element).closest?.('[data-find-skip]'))) return;
      clearTimeout(t); t = window.setTimeout(() => run(q, at.current, false), 160);
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => { mo.disconnect(); clearTimeout(t); };
  }, [open, q, run]);

  const step = (d: 1 | -1) => { const n = stepIndex(index, total, d); setIndex(n); at.current = n; engine.go(n); };
  const everywhere = () => { const text = q; setOpen(false); fetef.open(text); };
  return (
    <FindBar open={open} query={q} onQuery={setQ} total={total} index={index} inputRef={field} onNext={() => step(1)} onPrev={() => step(-1)} onClose={() => setOpen(false)}
      emptyAction={<PillButton size="sm" onClick={everywhere}>Search everywhere in ⌘K</PillButton>} />
  );
}
