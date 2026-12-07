// senes's keymap: one file, every chord unique inside senes, clear of ozo's global keys, browser chords backed by a
// second chord, and the registry runs them only on the senes route and only when they should.
import { describe, expect, test } from 'bun:test';
import { createRegistry, memoryStorage } from '../shortcuts/registry';
import { RESERVED } from '../shortcuts/reserved';
import { ozoCommands } from '../shortcuts/ozo';
import { lopolCommands } from '../lopol/keys';
import { DAW_SCOPE, SENES_KEYS, senesCommands } from './keys';
import { BAR, lowTideSong } from './song';
import { consolidateArr, duplicateArr, duplicateSlot, loopTo, quantiseClip, renameClip, splitArr, toggleArr } from './edits';
import { arrangementNotes } from './song';

const noop = () => {};
const press = (code: string, key: string, mods: Partial<{ metaKey: boolean; shiftKey: boolean; altKey: boolean; ctrlKey: boolean }> = {}) =>
  ({ code, key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods, preventDefault: noop });

function registry(free = true) {
  const reg = createRegistry({ storage: memoryStorage(), mac: true, reserved: RESERVED });
  const ran: string[] = [];
  const run = Object.fromEntries(SENES_KEYS.map((k) => [k.id, () => ran.push(k.id)]));
  reg.register(ozoCommands({ toggleHud: noop, collapseHud: noop, toggleSheet: noop, openSheet: noop, openPalette: noop, openShortcuts: noop, toggleDocks: noop, cleanView: noop, togglePunup: noop }));
  reg.register(lopolCommands(new Proxy({}, { get: () => () => false }) as never));
  reg.register(senesCommands(run, { on: () => true, free: () => free }));
  return { reg, ran };
}

describe('senes keymap', () => {
  test('the Live-familiar set is all there', () => {
    const by = Object.fromEntries(SENES_KEYS.map((k) => [k.id, k.keys[0]]));
    expect(by).toMatchObject({
      'daw.play': 'Space', 'daw.view': 'Tab', 'daw.duplicate': 'Mod+d', 'daw.splitClip': 'Mod+e', 'daw.consolidate': 'Mod+j', 'daw.deactivate': '0',
      'daw.loop': 'Mod+l', 'daw.rename': 'Mod+r', 'daw.record': 'F9', 'daw.draw': 'b', 'daw.zoomOut': 'q', 'daw.zoomIn': 'w', 'daw.quantise': 'Mod+u',
    });
  });
  test('no chord twice inside senes, none clashing with ozo\'s global keys, every browser chord has a second', () => {
    const { reg } = registry();
    const bad = reg.conflicts().filter((c) => c.kind === 'clash' && (c.a.startsWith('daw.') || c.b.startsWith('daw.')));
    expect(bad).toEqual([]);
    const reserved = reg.conflicts().filter((c) => c.kind === 'reserved' && c.a.startsWith('daw.'));
    for (const r of reserved) expect(reg.keysOf(r.a).length).toBeGreaterThan(1);
    for (const k of ['Mod+k', 'Mod+Shift+.', 'Alt+l', 'h', 'Shift+/']) for (const c of reg.list((x) => x.id.startsWith('daw.'))) expect(reg.keysOf(c.id)).not.toContain(k);
  });
  test('they run on the senes route only; bare keys step aside while a control has focus', () => {
    const { reg, ran } = registry();
    reg.handle(press('Space', ' '));
    expect(ran).toEqual([]);
    reg.setScopes([DAW_SCOPE]);
    reg.handle(press('Space', ' '));
    reg.handle(press('KeyD', 'd', { metaKey: true }));
    reg.handle(press('Digit0', '0'));
    reg.handle(press('F9', 'F9'));
    expect(ran).toEqual(['daw.play', 'daw.duplicate', 'daw.deactivate', 'daw.record']);
    const busy = registry(false);
    busy.reg.setScopes([DAW_SCOPE]);
    busy.reg.handle(press('Tab', 'Tab'));
    busy.reg.handle(press('KeyD', 'd', { metaKey: true }));
    expect(busy.ran).toEqual(['daw.duplicate']);
  });
  test('rebinding is kept per machine', () => {
    const storage = memoryStorage();
    const a = createRegistry({ storage, mac: true });
    a.register(senesCommands({ 'daw.draw': noop }, { on: () => true, free: () => true }));
    a.rebind('daw.draw', ['d']);
    const b = createRegistry({ storage, mac: true });
    b.register(senesCommands({ 'daw.draw': noop }, { on: () => true, free: () => true }));
    expect(b.keysOf('daw.draw')).toEqual(['d']);
  });
});

describe('senes edits', () => {
  const song = () => { const s = lowTideSong(); return s; };
  test('duplicate an arrangement clip after itself, a slot into the next empty slot', () => {
    const s = song(), a = s.arrangement[0]!;
    const d = duplicateArr(s, a.id)!;
    expect(d.arrangement!.at(-1)).toMatchObject({ track: a.track, start: a.start + a.length, clip: a.clip });
    const ds = duplicateSlot(s, 1, 1)!; // bass, verse: the next empty bass slot is Break (4)
    expect(ds.to).toEqual({ t: 1, s: 4 });
    expect(ds.slots![1]![4]).toBe(Object.keys(ds.clips!)[0]);
    expect(duplicateSlot(s, 1, 0)).toBeNull(); // empty slot
  });
  test('split at a beat keeps every note where it was', () => {
    const s = song(), a = s.arrangement.find((x) => x.track === 1)!;
    const before = arrangementNotes(s, 1, a.start, a.start + a.length);
    const e = splitArr(s, a.id, a.start + 6 * BAR)!;
    const after = arrangementNotes({ ...s, arrangement: e.arrangement! }, 1, a.start, a.start + a.length);
    expect(after.map((x) => x.at)).toEqual(before.map((x) => x.at));
    expect(splitArr(s, a.id, a.start)).toBeNull();
  });
  test('consolidate joins the clips touching it into one clip with the same notes', () => {
    const s = song(), a = s.arrangement.find((x) => x.track === 0)!;
    const lo = 0, hi = s.arrangement.filter((x) => x.track === 0).reduce((m, x) => Math.max(m, x.start + x.length), 0);
    const before = arrangementNotes(s, 0, lo, hi);
    const e = consolidateArr(s, a.id)!;
    const s2 = { ...s, arrangement: e.arrangement!, clips: { ...s.clips, ...e.clips! } };
    expect(s2.arrangement.filter((x) => x.track === 0)).toHaveLength(1);
    expect(arrangementNotes(s2, 0, lo, hi).map((x) => [x.at, x.note])).toEqual(before.map((x) => [x.at, x.note]));
  });
  test('deactivate silences a clip; loop, rename, quantise', () => {
    const s = song(), a = s.arrangement.find((x) => x.track === 1)!;
    const off = toggleArr(s, a.id)!;
    expect(arrangementNotes({ ...s, arrangement: off.arrangement! }, 1, a.start, a.start + a.length)).toEqual([]);
    expect(loopTo(s, a.id)!.loop).toEqual({ start: a.start, end: a.start + a.length });
    expect(renameClip(s, a.clip, '  Deep  ')!.clips![a.clip]!.name).toBe('Deep');
    expect(renameClip(s, a.clip, '   ')).toBeNull();
    const c = s.clips[a.clip]!;
    s.clips[a.clip] = { ...c, notes: [{ t: 0.3, len: 1, note: 40, vel: 1 }] };
    expect(quantiseClip(s, a.clip)!.clips![a.clip]!.notes[0]!.t).toBe(0.25);
  });
});
