// bilib's Worker: finish, measure, tag and encode a raw render off the page's thread (post.ts build()).
import { build } from './post';
import type { ItemSpec } from './types';

interface Job { n: number; spec: ItemSpec; left: Float32Array; right: Float32Array; sampleRate: number; createdAt: string }

self.onmessage = async (e: MessageEvent<Job>) => {
  const j = e.data;
  try {
    const item = await build({ left: j.left, right: j.right, sampleRate: j.sampleRate }, j.spec, j.createdAt);
    (self as unknown as Worker).postMessage({ n: j.n, item }, [item.wav.buffer, ...(item.mid ? [item.mid.buffer] : [])]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ n: j.n, error: err instanceof Error ? err.message : String(err) });
  }
};
