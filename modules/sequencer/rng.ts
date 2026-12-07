// Seeded randomness that does not depend on call order: the value for (seed, a, b) is always the same, so a pattern
// with probabilities or a random arp plays the same way every time it is played from the same seed.

/** A 32-bit integer hash of the inputs (a murmur-style mix). */
export function hash32(...parts: number[]): number {
  let h = 0x9e3779b9;
  for (const p of parts) {
    let k = Math.imul(Math.floor(p) | 0, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** A number in [0, 1) for these inputs. */
export const unit = (...parts: number[]): number => hash32(...parts) / 4294967296;
