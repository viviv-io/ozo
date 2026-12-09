// A row that scrolls sideways easily (8 Dec 2026, the owner: "need to be able to scroll horizontally easier in the
// mixer"): the wheel scrolls it sideways (except over a fader, knob or slider, which keep the wheel for their value),
// dragging its empty background pans it, ‹ and › buttons step a few strips, and its scrollbar stays visible.
import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Don't pan-steal clicks from strip FX chips/+, EQ, or other controls. */
const CONTROL = '[role="slider"], input, select, textarea, .fader, .knob, .channel-strip-fader, .ck-fx, .ck-fx-chip, .ck-fx-add, .ck-eq-btn, .channel-strip-slot[data-slot="inserts"]';

export function HScroll({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ends, setEnds] = useState({ left: true, right: true });
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const edges = () => setEnds({ left: el.scrollLeft <= 1, right: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 });
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest(CONTROL)) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault(); el.scrollLeft += e.deltaY;
    };
    let drag: { x: number; at: number } | null = null;
    const down = (e: PointerEvent) => { if (e.button !== 0 || (e.target as HTMLElement).closest(`${CONTROL}, button, a`)) return; drag = { x: e.clientX, at: el.scrollLeft }; el.dataset.panning = ''; };
    const move = (e: PointerEvent) => { if (drag) el.scrollLeft = drag.at - (e.clientX - drag.x); };
    const up = () => { drag = null; delete el.dataset.panning; };
    el.addEventListener('wheel', wheel, { passive: false }); el.addEventListener('scroll', edges, { passive: true });
    el.addEventListener('pointerdown', down); addEventListener('pointermove', move); addEventListener('pointerup', up);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(edges); ro?.observe(el); edges();
    return () => { el.removeEventListener('wheel', wheel); el.removeEventListener('scroll', edges); el.removeEventListener('pointerdown', down); removeEventListener('pointermove', move); removeEventListener('pointerup', up); ro?.disconnect(); };
  }, []);
  const step = (dir: number) => { const el = ref.current; if (el) el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.6), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  return (
    <div className="hscroll">
      <button type="button" className="hscroll-btn" data-side="left" disabled={ends.left} onClick={() => step(-1)} aria-label={`Scroll ${label} left`}>‹</button>
      <div ref={ref} className="hscroll-row" role="group" aria-label={label}>{children}</div>
      <button type="button" className="hscroll-btn" data-side="right" disabled={ends.right} onClick={() => step(1)} aria-label={`Scroll ${label} right`}>›</button>
    </div>
  );
}
