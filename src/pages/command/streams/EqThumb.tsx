// A beleb curve the size of a word, for a mixer strip that has an EQ (8 Dec 2026). Light on purpose: design.ts only, so
// the editor itself (EqEditor.tsx, beleb's own BelebEditor) loads only when an EQ is opened.
import { useMemo } from 'react';
import { logFreqs, totalCurve, type BelebState } from '../../../../modules/eq/design';

const FREQS = logFreqs(40, 20, 20000);
const RANGE = 18;

/** The SVG path of a state's total curve in a w×h box (±18 dB). Exported for tests. */
export function curvePath(state: BelebState, w: number, h: number, sr = 48000): string {
  const db = totalCurve(state, FREQS, sr).avg;
  const y = (v: number) => (h / 2 - (Math.max(-RANGE, Math.min(RANGE, v)) / RANGE) * (h / 2)).toFixed(1);
  return Array.from(db, (v, i) => `${i ? 'L' : 'M'}${((i / (db.length - 1)) * w).toFixed(1)} ${y(v)}`).join(' ');
}

export function EqThumb({ state, color, w = 56, h = 18 }: { state: BelebState; color: string; w?: number; h?: number }) {
  const d = useMemo(() => curvePath(state, w, h), [state, w, h]);
  return (
    <svg className="ck-eq-thumb" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <line x1="0" x2={w} y1={h / 2} y2={h / 2} stroke="var(--hairline)" strokeWidth="1" />
      <path d={d} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
