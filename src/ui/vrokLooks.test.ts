import { expect, test } from 'bun:test';
import { get } from 'holo-arsenal';

const IDS = [
  'fold-churn', 'fold-nebula', 'fold-ribbon', 'fold-bulb',
  'daemon-veil', 'psyche-foam',
  'liquid-splash', 'jewel-333', 'emerald-mask', 'violet-grove', 'rain-room',
  'acid-dazzle', 'tessera', 'cellward', 'terminal-root', 'chunk-yard', 'voxel-keep',
];

test('vrok pictures resolve from the arsenal the station serves', () => {
  for (const id of IDS) expect(get(id)?.kind, id).toBe('shader');
  expect(get('cyber-poker')).toBeUndefined();
  expect(get('rim-glow')).toBeUndefined();
});
