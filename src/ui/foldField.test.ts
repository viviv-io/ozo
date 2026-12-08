// Shade fold looks (preview-shader / preview-shader-2) via the linked holo-arsenal.
import { describe, expect, test } from 'bun:test';
import { get, list } from 'holo-arsenal';

const FOLDS = [
  { id: 'fold-churn', name: 'Fold churn' },
  { id: 'fold-nebula', name: 'Fold nebula' },
  { id: 'fold-ribbon', name: 'Fold ribbon' },
  { id: 'fold-bulb', name: 'Fold bulb' },
] as const;

describe('shade fold looks', () => {
  for (const f of FOLDS) {
    test(`${f.name} is registered for Holo`, () => {
      const d = get(f.id);
      expect(d).toBeDefined();
      if (!d) throw new Error(`missing ${f.id}`);
      expect(d.family).toBe('holo');
      expect(d.kind).toBe('shader');
      if (d.kind === 'shader') expect(d.feedback).toBe(true);
      expect(d.name).toBe(f.name);
      expect(list().some((x) => x.id === f.id)).toBe(true);
    });
  }
});
