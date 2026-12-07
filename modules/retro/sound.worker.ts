// Synthesises the retro pack's sounds off the main thread (some take a second or two), and sends the samples back.
import { renderSound } from './sounds';

self.onmessage = (e: MessageEvent<{ id: string; dry?: boolean }>) => {
  const { id, dry = false } = e.data;
  const s = renderSound(id, dry);
  if (!s) { (self as unknown as Worker).postMessage({ id, dry, error: 'no such sound' }); return; }
  const left = s.left.slice(), right = s.right.slice();
  (self as unknown as Worker).postMessage({ id, dry, left, right, sampleRate: s.sampleRate }, [left.buffer, right.buffer]);
};
