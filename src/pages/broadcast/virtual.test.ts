import { describe, expect, test } from 'bun:test';
import { ingestUrl, parseFolof, parseVirtual, seedFor, virtualSet } from './virtual';

test('a virtual stream page reads its id, port and look from the address', () => {
  expect(parseVirtual('monitor=0')).toBeNull();
  expect(parseVirtual('virtual=ozo-d&ingest=80')).toBeNull(); // no privileged ports
  expect(parseVirtual('virtual=../x&ingest=40000')).toBeNull();
  const v = parseVirtual('virtual=ozo-d&ingest=40000&theme=f&lockup=l4&genre=dnb')!;
  expect(v).toEqual({ id: 'ozo-d', port: 40000, theme: 'F', lockup: 'L4', genre: 'dnb', look: null, mood: null, scan: false, token: null, hide: [], folof: null, folofControl: true, drift: null, capture: null });
  expect(parseVirtual('virtual=a&ingest=40000&look=tape-wake&scan=1')).toMatchObject({ look: 'tape-wake', scan: true });
  expect(parseVirtual('virtual=a&ingest=40000&look=../x')!.look).toBeNull();
  expect(seedFor(v, 5)).not.toBe(seedFor({ ...v, id: 'ozo-f' }, 5));
  expect(parseVirtual('virtual=a&ingest=40000&theme=Z&lockup=L9&genre=polka')).toEqual({ id: 'a', port: 40000, theme: null, lockup: null, genre: null, look: null, mood: null, scan: false, token: null, hide: [], folof: null, folofControl: true, drift: null, capture: null });
  // chunks only ever go to loopback
  expect(ingestUrl(v, 'p1')).toBe('ws://127.0.0.1:40000/ingest?page=p1&stream=ozo-d');
});

describe('virtualSet (the Streams page pickers)', () => {
  test('applies known values, ignores unknown ones, reports only changes', async () => {
    const { parseVirtual, virtualSet } = await import('./virtual');
    const v = parseVirtual('virtual=a&ingest=5000&theme=D&lockup=L3&genre=jungle&mood=dark')!;
    expect(v.mood).toBe('dark');
    expect(virtualSet(v, { theme: 'f', lockup: 'L9', genre: 'nope', mood: 'bright', look: 'Bad Look' })).toEqual({ theme: 'F', mood: 'bright' });
    expect(v).toMatchObject({ theme: 'F', lockup: 'L3', genre: 'jungle', mood: 'bright', look: null });
    expect(virtualSet(v, { theme: 'F' })).toEqual({});
    expect(virtualSet(v, { genre: null, look: 'laser-grid' })).toEqual({ genre: null, look: 'laser-grid' });
  });
});

test('the ingest token rides in the page address and the socket address, hex only', () => {
  const v = parseVirtual('virtual=ozo-d&ingest=40000&t=0123456789abcdef0123456789abcdef')!;
  expect(v.token).toBe('0123456789abcdef0123456789abcdef');
  expect(ingestUrl(v, 'p1')).toBe('ws://127.0.0.1:40000/ingest?page=p1&stream=ozo-d&t=0123456789abcdef0123456789abcdef');
  expect(parseVirtual('virtual=ozo-d&ingest=40000&t=../../x')!.token).toBeNull();
});

test('a stream hides the overlay pieces picked for it (?hide=), and a picker changes them live', () => {
  const v = parseVirtual('virtual=a&ingest=40000&hide=poll,bursts,nope')!;
  expect(v.hide).toEqual(['poll', 'bursts']);
  expect(virtualSet(v, { hide: 'poll,bursts' })).toEqual({});
  expect(virtualSet(v, { hide: 'nowPlaying' })).toEqual({ hide: ['nowPlaying'] });
  expect(v.hide).toEqual(['nowPlaying']);
  expect(virtualSet(v, { hide: null })).toEqual({ hide: [] });
});

test('a stream may show a folof preset (?folof=), following the control channel unless control=0', () => {
  expect(parseFolof(new URLSearchParams('folof=voxel-shell'))).toEqual({ folof: 'voxel-shell', folofControl: true, drift: null });
  expect(parseFolof(new URLSearchParams('folof=voxel-shell&control=0'))).toEqual({ folof: 'voxel-shell', folofControl: false, drift: null });
  expect(parseFolof(new URLSearchParams('folof=../x')).folof).toBeNull();
  expect(parseFolof(new URLSearchParams('')).folof).toBeNull();
  const v = parseVirtual('virtual=a&ingest=40000&folof=voxel-chrome')!;
  expect(v).toMatchObject({ folof: 'voxel-chrome', folofControl: true });
  // the Streams page's picker: another preset melds, empty goes back to Holo, a bad id is ignored
  expect(virtualSet(v, { folof: 'voxel-shell' })).toEqual({ folof: 'voxel-shell' });
  expect(virtualSet(v, { folof: 'Bad Id' })).toEqual({});
  expect(virtualSet(v, { folof: null })).toEqual({ folof: null });
  expect(v.folof).toBeNull();
});

test('a stream may drift (the overlay\'s options): alone it starts folof on the first look, and changes live', () => {
  const q = 'folof=voxel-shell&drift=voxel-shell:3,voxel-ecto-bloom:2,prism-drift:1&hold=90&meld=4&wander=0.5';
  expect(parseFolof(new URLSearchParams(q))).toEqual({ folof: 'voxel-shell', folofControl: true, drift: 'voxel-shell:3,voxel-ecto-bloom:2,prism-drift:1 hold=90 meld=4 wander=0.5' });
  expect(parseFolof(new URLSearchParams('drift=voxel-ecto-bloom:2,voxel-shell'))).toMatchObject({ folof: 'voxel-ecto-bloom', drift: 'voxel-ecto-bloom:2,voxel-shell' });
  expect(parseFolof(new URLSearchParams('drift=../x')).drift).toBeNull();
  const v = parseVirtual('virtual=a&ingest=40000&folof=voxel-shell')!;
  expect(virtualSet(v, { drift: 'voxel-shell:3,prism-drift:1 hold=60' })).toEqual({ drift: 'voxel-shell:3,prism-drift:1 hold=60' });
  expect(virtualSet(v, { drift: 'rm -rf' })).toEqual({});
  expect(virtualSet(v, { drift: null })).toEqual({ drift: null });
});

test('capture=starfield-dashboard is the only accepted canvas capture source', () => {
  expect(parseVirtual('virtual=a&ingest=40000&capture=starfield-dashboard')!.capture).toBe('starfield-dashboard');
  expect(parseVirtual('virtual=a&ingest=40000&capture=fullscreen')!.capture).toBeNull();
  const v = parseVirtual('virtual=a&ingest=40000')!;
  expect(virtualSet(v, { capture: 'starfield-dashboard' })).toEqual({ capture: 'starfield-dashboard' });
  expect(virtualSet(v, { capture: null })).toEqual({ capture: null });
});
