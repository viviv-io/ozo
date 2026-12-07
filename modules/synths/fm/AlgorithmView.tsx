// The current FM algorithm drawn into maia-ui's ScopeFrame: carriers on the bottom row, each modulator above what it
// feeds, arrows down, op 4's feedback loop, and each operator's box filled to its level.
import { useEffect, useRef } from 'react';
import { ScopeFrame } from 'maia-ui';
import { ALGORITHMS } from './processor.js';

/** Row of each operator: carriers 0, a modulator one above the highest thing it feeds. */
export function rows(alg: number): number[] {
  const a = ALGORITHMS[alg] ?? ALGORITHMS[0]!;
  const row = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) for (const m of a.mods[i]!) row[m] = Math.max(row[m]!, row[i]! + 1);
  // A modulator's row depends on its target's, and targets have lower numbers, so one more pass settles it.
  for (let i = 0; i < 4; i++) for (const m of a.mods[i]!) row[m] = Math.max(row[m]!, row[i]! + 1);
  return row;
}

export function AlgorithmView({ alg, levels, feedback }: { alg: number; levels: number[]; feedback: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = devicePixelRatio;
    const w = (c.width = c.clientWidth * dpr), h = (c.height = c.clientHeight * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, w, h);
    const a = ALGORITHMS[alg] ?? ALGORITHMS[0]!;
    const row = rows(alg);
    const depth = Math.max(...row) + 1;
    const css = getComputedStyle(c);
    const ink = css.getPropertyValue('--ink').trim() || '#eee';
    const dim = css.getPropertyValue('--ink-dim').trim() || '#999';
    const bw = 46 * dpr, bh = 26 * dpr;
    const pos: [number, number][] = [];
    for (let r = 0; r < depth; r++) {
      const ops = [0, 1, 2, 3].filter((i) => row[i] === r);
      ops.forEach((op, k) => {
        const x = (w * (k + 1)) / (ops.length + 1);
        const y = h - bh - 16 * dpr - (r * (h - bh - 28 * dpr)) / Math.max(1, depth - 1 || 1);
        pos[op] = [x, depth === 1 ? h / 2 : y];
      });
    }
    g.lineWidth = 1.4 * dpr;
    g.strokeStyle = dim;
    g.fillStyle = dim;
    for (let i = 0; i < 4; i++) {
      for (const m of a.mods[i]!) {
        const [x0, y0] = pos[m]!, [x1, y1] = pos[i]!;
        g.beginPath(); g.moveTo(x0, y0 + bh / 2); g.lineTo(x1, y1 - bh / 2); g.stroke();
        g.beginPath(); g.moveTo(x1, y1 - bh / 2); g.lineTo(x1 - 4 * dpr, y1 - bh / 2 - 7 * dpr); g.lineTo(x1 + 4 * dpr, y1 - bh / 2 - 7 * dpr); g.fill();
      }
    }
    for (const c0 of a.carriers) {
      const [x, y] = pos[c0]!;
      g.beginPath(); g.moveTo(x, y + bh / 2); g.lineTo(x, h - 2 * dpr); g.stroke();
    }
    if (feedback > 0) {
      const [x, y] = pos[3]!;
      g.globalAlpha = 0.4 + 0.6 * feedback;
      g.beginPath(); g.moveTo(x + bw / 2, y); g.lineTo(x + bw / 2 + 12 * dpr, y); g.lineTo(x + bw / 2 + 12 * dpr, y - bh / 2 - 8 * dpr);
      g.lineTo(x, y - bh / 2 - 8 * dpr); g.lineTo(x, y - bh / 2); g.stroke();
      g.globalAlpha = 1;
    }
    g.font = `${12 * dpr}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let i = 0; i < 4; i++) {
      const [x, y] = pos[i]!;
      const lv = Math.min(1, Math.max(0, levels[i] ?? 0));
      g.globalAlpha = 0.18;
      g.fillStyle = ink;
      g.fillRect(x - bw / 2, y + bh / 2 - bh * lv, bw, bh * lv);
      g.globalAlpha = 1;
      g.strokeStyle = a.carriers.includes(i) ? ink : dim;
      g.strokeRect(x - bw / 2, y - bh / 2, bw, bh);
      g.fillStyle = ink;
      g.fillText(String(i + 1), x, y);
    }
  }, [alg, levels, feedback]);
  return <ScopeFrame canvasRef={ref} height={170} label={`${(ALGORITHMS[alg] ?? ALGORITHMS[0]!).name} · bright edge: carrier, heard; dim: modulator`} />;
}
