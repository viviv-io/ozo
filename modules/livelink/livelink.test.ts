import { afterAll, expect, test } from 'bun:test';
import { beatAt, chipText, EMPTY, isLoopback, noteMessage, parseLive } from './protocol';
import { panic, playNotes, snapshot, start, stop } from './index';

const live = (o: Record<string, unknown> = {}) => JSON.stringify({ v: 1, type: 'live', tempo: 140, playing: true, beat: 16, sig: [4, 4], scene: 'Drop', clip: 'bass', selected: 'bass', track: 'Keys', level: [0.5, 0.25], device: '0.1.0', ...o });

test('parses a device datagram and clamps it', () => {
  const s = parseLive(live({ tempo: 5000, level: [2, -1], scene: 'x'.repeat(500) }))!;
  expect(s.tempo).toBe(999);
  expect(s.level).toEqual([1, 0]);
  expect(s.scene.length).toBe(120);
  expect(parseLive('{"type":"other"}')).toBeNull();
  expect(parseLive('not json')).toBeNull();
  expect(parseLive('x'.repeat(5000))).toBeNull();
});

test('beat moves on at the tempo only while playing', () => {
  const s = parseLive(live())!;
  expect(beatAt(s, 0, 1000)).toBeCloseTo(16 + 140 / 60, 5);
  expect(beatAt({ ...s, playing: false }, 0, 1000)).toBe(16);
});

test('chip text and note messages', () => {
  expect(chipText(true, { ...EMPTY, tempo: 140, playing: true })).toBe('Live linked · 140 bpm');
  expect(chipText(false, EMPTY)).toBe('Live not linked');
  expect(JSON.parse(noteMessage(60, 200)!)).toEqual({ v: 1, type: 'note', pitch: 60, velocity: 127 });
  expect(noteMessage(128, 100)).toBeNull();
  expect(noteMessage(60.5, 100)).toBeNull();
});

test('loopback only', () => {
  for (const h of ['127.0.0.1', '::1', '[::1]', 'localhost', '::ffff:127.0.0.1']) expect(isLoopback(h)).toBe(true);
  for (const h of ['0.0.0.0', '192.168.1.4', '10.0.0.1', 'example.com']) expect(isLoopback(h)).toBe(false);
});

afterAll(() => stop());

test('hears a device on a free port, acks it and sends notes back', async () => {
  const snap = await start(0);
  expect(snap.listening).toBe(true);
  const port = snap.port;
  expect(port).toBeGreaterThan(0);
  const got: string[] = [];
  const dev = await Bun.udpSocket({ hostname: '127.0.0.1', port: 0, socket: { data(_s, buf) { got.push(new TextDecoder().decode(buf)); } } });
  expect(playNotes([{ pitch: 60 }])).toBe(0); // not linked yet: nothing goes out
  dev.send(live(), port, '127.0.0.1');
  for (let i = 0; i < 50 && !snapshot().linked; i++) await Bun.sleep(10);
  expect(snapshot().linked).toBe(true);
  expect(snapshot().state.scene).toBe('Drop');
  expect(playNotes([{ pitch: 62, velocity: 90, ms: 20 }])).toBe(1);
  expect(panic()).toBe(true);
  for (let i = 0; i < 50 && got.length < 4; i++) await Bun.sleep(10);
  const types = got.map((g) => JSON.parse(g));
  expect(types[0]).toEqual({ v: 1, type: 'ack' });
  expect(types).toContainEqual({ v: 1, type: 'note', pitch: 62, velocity: 90 });
  expect(types).toContainEqual({ v: 1, type: 'panic' });
  dev.close();
});
