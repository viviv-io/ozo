// Renders fm's break loops off the main thread (a two-bar DrumCore render takes tens to hundreds of ms).
import { renderPlan } from './breakRender';
import type { Stereo } from '../synths/drums/breaks';
import type { BreakPlan } from './colour';

const cache = new Map<string, Stereo>();
self.onmessage = (e: MessageEvent<{ id: number; plan: BreakPlan; sr: number }>) => {
  const { id, plan, sr } = e.data;
  const a = renderPlan(plan, sr, cache);
  const left = a.left.slice(), right = a.right.slice();
  (self as unknown as Worker).postMessage({ id, left, right, sampleRate: a.sampleRate }, [left.buffer, right.buffer]);
};
