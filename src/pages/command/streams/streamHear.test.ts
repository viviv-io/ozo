import { expect, test } from 'bun:test';
import { streamIdFromRows } from './streamHear';

test('streamIdFromRows picks the first running stream', () => {
  expect(streamIdFromRows(undefined)).toBeNull();
  expect(streamIdFromRows([])).toBeNull();
  expect(streamIdFromRows([{ spec: { id: 'ozo-d' }, status: null }])).toBeNull();
  expect(streamIdFromRows([{ spec: { id: 'ozo-d' }, status: { state: 'recording' } }])).toBe('ozo-d');
  expect(streamIdFromRows([
    { spec: { id: 'idle' }, status: null },
    { spec: { id: 'ozo-d' }, status: { state: 'recording' } },
  ])).toBe('ozo-d');
});
