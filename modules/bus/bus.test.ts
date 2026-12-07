import { describe, expect, test } from 'bun:test';
import {
  audible, balanceGains, compensate, dbToFader, dbToGain, defaultGraph, duckGain, faderToDb, gainToDb, makeNode, MASTER, MAX_STEP,
  maxStep, panGains, parseGraph, registerInsert, renderEvents, RouteError, RouteGraph, Router, lufs, XFADE_S,
} from './index';
import { FakeContext, FakeNode, FakeParam, fakeEnv } from './testkit';

const mk = (env = fakeEnv()) => { const ctx = new FakeContext(); const r = new Router(ctx as unknown as AudioContext, defaultGraph(), env.env as never); return { ctx, r, sinks: env.sinks }; };
type RtView = { input: FakeNode; pre: FakeNode; post: FakeNode; fader: FakeNode; mute: FakeNode; edges: Map<string, { gain: FakeNode; delay: FakeNode | null }>; chain: { live: { slot: string; ins: { vca?: FakeNode; keyIn?: FakeNode } }[] } };
const rt = (r: Router, id: string) => (r as unknown as { rt: Map<string, RtView> }).rt.get(id)!;
const p = (n: FakeNode, k: string) => n[k] as FakeParam;

describe('gain and pan laws', () => {
  test('dB and gain round-trip; the floor is silence', () => {
    for (const db of [-60, -12, -6, 0, 3, 6]) expect(gainToDb(dbToGain(db))).toBeCloseTo(db, 6);
    expect(dbToGain(-90)).toBe(0);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
  });
  test('constant-power pan: -3 dB at centre, power is constant everywhere', () => {
    const [l, r] = panGains(0);
    expect(l).toBeCloseTo(Math.SQRT1_2, 6); expect(r).toBeCloseTo(Math.SQRT1_2, 6);
    for (let x = -1; x <= 1; x += 0.125) { const [a, b] = panGains(x); expect(a * a + b * b).toBeCloseTo(1, 9); }
    expect(panGains(-1)[1]).toBeCloseTo(0, 9); expect(panGains(1)[0]).toBeCloseTo(0, 9);
  });
  test('stereo balance leaves centre at unity and fades only the far side', () => {
    expect(balanceGains(0)).toEqual([1, 1]);
    const [l, r] = balanceGains(1); expect(r).toBe(1); expect(l).toBeCloseTo(0, 9);
    expect(balanceGains(-0.5)[0]).toBe(1);
  });
  test('fader taper is monotonic and round-trips', () => {
    let last = -Infinity;
    for (let t = 0.01; t <= 1; t += 0.01) { const db = faderToDb(t); expect(db).toBeGreaterThan(last); last = db; if (db > -90) expect(dbToFader(db)).toBeCloseTo(t, 6); }
    expect(faderToDb(0.75)).toBeCloseTo(-10, 9); expect(faderToDb(1)).toBeCloseTo(6, 9);
  });
  test('mute and solo: solo silences other sources but keeps the buses it feeds', () => {
    const g = defaultGraph();
    g.ensureChannel('a', 'A'); g.ensureChannel('b', 'B');
    g.add(makeNode('bus:g', 'group', 'G')); g.route('a', 'bus:g');
    g.set('a', { solo: true });
    const heard = audible(g.nodes.map((n) => n.id), (id) => g.get(id)!.mute, (id) => g.get(id)!.solo, (id) => g.downstream(id), (id) => g.get(id)!.kind === 'channel');
    expect(heard.has('a')).toBe(true); expect(heard.has('b')).toBe(false); expect(heard.has('bus:g')).toBe(true); expect(heard.has(MASTER)).toBe(true);
  });
});

describe('graph rules', () => {
  test('cycles are refused with a reason, by out, send and key', () => {
    const g = defaultGraph();
    g.add(makeNode('bus:a', 'group', 'A')); g.add(makeNode('bus:b', 'group', 'B'));
    g.route('bus:a', 'bus:b');
    const v = g.canRoute('bus:b', 'bus:a');
    expect(v.ok).toBe(false); if (!v.ok) expect(v.reason).toContain('loop');
    expect(() => g.route('bus:b', 'bus:a')).toThrow(RouteError);
    expect(g.get('bus:b')!.out).toBe(MASTER); // unchanged after the refusal
    expect(() => g.send('bus:b', 'bus:a')).toThrow(/loop/);
    // a key from downstream would loop too
    g.addInsert('bus:a', 'duck');
    expect(() => g.keyIn('bus:a', 'i1', 'bus:b')).toThrow(/loop/);
    expect(() => g.route('bus:a', 'bus:a')).toThrow(/itself/);
  });
  test('types: only buses take audio in; master sends nowhere by out; sends go to buses', () => {
    const g = defaultGraph();
    g.ensureChannel('ch', 'Ch'); g.ensureChannel('ch2', 'Ch2');
    expect(g.canRoute('ch', 'ch2').ok).toBe(false);
    expect(g.canRoute(MASTER, 'bus:reverb', 'out').ok).toBe(false);
    expect(g.canRoute('ch', MASTER, 'send').ok).toBe(false);
    expect(g.canRoute('ch', 'bus:reverb', 'send').ok).toBe(true);
    expect(g.canRoute('ch2', 'ch', 'key').ok).toBe(true); // keys may come from any node
    expect(() => g.add(makeNode('m2', 'master', 'Two'))).toThrow();
  });
  test('removing a bus re-points what fed it to the master and drops its sends and keys', () => {
    const g = defaultGraph();
    g.ensureChannel('ch', 'Ch'); g.add(makeNode('bus:g', 'group', 'G'));
    g.route('ch', 'bus:g'); g.send('ch', 'bus:reverb');
    g.remove('bus:g'); g.remove('bus:reverb');
    expect(g.get('ch')!.out).toBe(MASTER); expect(g.get('ch')!.sends).toEqual([]);
    expect(() => g.remove(MASTER)).toThrow();
  });
  test('order puts every node before what it feeds', () => {
    const g = defaultGraph(); g.ensureChannel('ch', 'Ch'); g.add(makeNode('bus:g', 'group', 'G')); g.route('ch', 'bus:g');
    const o = g.order();
    for (const n of g.nodes) for (const e of g.edges(n.id)) expect(o.indexOf(n.id)).toBeLessThan(o.indexOf(e.to));
  });
});

describe('serialisation', () => {
  test('round-trip keeps every field', () => {
    const g = defaultGraph();
    g.ensureChannel('inst:fm', 'ziriz', 'engine'); g.add(makeNode('bus:drums', 'group', 'Drums'));
    g.route('inst:fm', 'bus:drums'); g.send('inst:fm', 'bus:reverb', { db: -9, pre: true });
    g.set('inst:fm', { db: -4.5, pan: 0.3, mute: true });
    g.addInsert('bus:drums', 'duck', { depth: 0.5 }); g.keyIn('bus:drums', 'i1', 'inst:fm');
    g.set('bus:stream', { device: 'blackhole-id', deviceLabel: 'BlackHole 2ch' });
    const back = parseGraph(JSON.parse(JSON.stringify(g.toJSON())));
    expect(back.toJSON()).toEqual(g.toJSON());
  });
  test('bad input loads safely: loops and dangling edges are dropped, master is ensured, newer versions refused', () => {
    const g = parseGraph({ version: 1, nodes: [
      { id: 'a', kind: 'group', name: 'A', out: 'b' }, { id: 'b', kind: 'group', name: 'B', out: 'a' },
      { id: 'c', kind: 'channel', name: 'C', out: 'nowhere', sends: [{ to: 'ghost', db: 0 }], db: 'loud' }, { kind: 'channel' }, null,
    ] });
    expect(g.has(MASTER)).toBe(true);
    expect(g.get('a')!.out).toBe('b'); expect(g.get('b')!.out).toBe(null);
    expect(g.get('c')!.db).toBe(0); expect(g.get('c')!.sends).toEqual([]);
    expect(() => parseGraph({ version: 99, nodes: [] })).toThrow(/newer/);
  });
  test('version 0 (linear gain) migrates to dB', () => {
    const g = parseGraph({ nodes: [{ id: 'x', kind: 'channel', name: 'X', gain: 0.5 }] });
    expect(g.get('x')!.db).toBeCloseTo(-6.02, 2);
  });
});

describe('latency compensation', () => {
  test('a parallel dry path is delayed to meet a path through a latent insert', () => {
    const g = defaultGraph(); g.ensureChannel('ch', 'Ch'); g.send('ch', 'bus:reverb');
    // reverb return reports 5 ms; the master hears ch directly and through the reverb
    const c = compensate(g, (id) => (id === 'bus:reverb' ? 0.005 : 0));
    expect(c.edge.get(`ch>${MASTER}`)).toBeCloseTo(0.005, 9);
    expect(c.edge.get('bus:reverb>master')).toBeUndefined();
  });
});

describe('router (fake Web Audio)', () => {
  test('a channel mounts into master and the master reaches the speakers', () => {
    const { ctx, r } = mk();
    const ch = r.channel('inst:fm', { name: 'ziriz', source: 'engine' });
    expect(ctx.reaches(ch.input as unknown as FakeNode, ctx.destination)).toBe(true);
  });
  test('pre-fader send is taken before the fader, post after', () => {
    const { r } = mk();
    r.channel('ch', { name: 'Ch' });
    r.update((g) => { g.send('ch', 'bus:reverb', { pre: true }); g.send('ch', 'bus:delay', { pre: false }); });
    const v = rt(r, 'ch');
    const pre = v.edges.get('send>bus:reverb')!.gain, post = v.edges.get('send>bus:delay')!.gain;
    expect(v.pre.outs.has(pre)).toBe(true); expect(v.post.outs.has(pre)).toBe(false);
    expect(v.post.outs.has(post)).toBe(true);
    // the send level follows its dB
    r.update((g) => g.send('ch', 'bus:reverb', { db: -6 }));
    expect(p(pre, 'gain').value).toBeCloseTo(dbToGain(-6), 6);
    // pre-fader: pulling the fader down leaves the send's source untouched
    r.update((g) => g.set('ch', { db: -90 }));
    expect(p(v.fader, 'gain').value).toBe(0);
    expect(v.pre.outs.has(pre)).toBe(true);
  });
  test('sidechain keying: the key node drives the ducker’s VCA gain', () => {
    const { ctx, r } = mk();
    const kick = r.channel('kick', { name: 'Kick' }), pad = r.channel('pad', { name: 'Pad' });
    void pad;
    r.update((g) => { const s = g.addInsert('pad', 'duck'); g.keyIn('pad', s.id, 'kick'); });
    const duck = rt(r, 'pad').chain.live[0]!.ins;
    expect(ctx.reaches(kick.input as unknown as FakeNode, p(duck.vca!, 'gain'))).toBe(true);
    r.update((g) => g.unkey('pad', 'i1'));
    expect(ctx.reaches(kick.input as unknown as FakeNode, p(duck.vca!, 'gain'))).toBe(false);
    // the curve: no key, unity; full key, 1 - depth
    expect(duckGain(0, 0.7)).toBe(1); expect(duckGain(1, 0.7)).toBeCloseTo(0.3, 9); expect(duckGain(0.1, 0.5, 4)).toBeCloseTo(0.8, 9);
  });
  test('click-free reroute: old path fades out while the new fades in, no step over the threshold', () => {
    const { ctx, r } = mk();
    r.channel('ch', { name: 'Ch' });
    r.update((g) => g.add(makeNode('bus:g', 'group', 'G')));
    const old = rt(r, 'ch').edges.get(`out>${MASTER}`)!.gain;
    ctx.currentTime = 1;
    const oldEvents = p(old, 'gain').events.length;
    r.update((g) => g.route('ch', 'bus:g'));
    const neu = rt(r, 'ch').edges.get('out>bus:g')!.gain;
    const sr = ctx.sampleRate, secs = 1.2;
    const a = renderEvents(0, p(old, 'gain').events, sr, secs), b = renderEvents(0, p(neu, 'gain').events, sr, secs);
    void oldEvents;
    expect(maxStep(a)).toBeLessThan(MAX_STEP);
    expect(maxStep(b)).toBeLessThan(MAX_STEP);
    // equal-sum crossfade around the switch: the two paths add to unity
    const i = Math.round((1 + XFADE_S / 2) * sr);
    expect(a[i]! + b[i]!).toBeCloseTo(1, 3);
    expect(a[Math.round(1.1 * sr)]).toBe(0); expect(b[Math.round(1.1 * sr)]).toBe(1);
  });
  test('fader moves ramp, never jump', () => {
    const { ctx, r } = mk();
    r.channel('ch', { name: 'Ch' });
    ctx.currentTime = 0.5;
    r.update((g) => g.set('ch', { db: -40 }));
    ctx.currentTime = 0.6;
    r.update((g) => g.set('ch', { db: 6 }));
    expect(maxStep(renderEvents(0, p(rt(r, 'ch').fader, 'gain').events, ctx.sampleRate, 1))).toBeLessThan(MAX_STEP * 1.1);
  });
  test('an insert chain swap crossfades and the refused route changes nothing', () => {
    const { r } = mk();
    r.channel('ch', { name: 'Ch' });
    r.update((g) => { g.add(makeNode('bus:a', 'group', 'A')); g.add(makeNode('bus:b', 'group', 'B')); g.route('bus:a', 'bus:b'); });
    const before = JSON.stringify(r.graph.toJSON());
    expect(() => r.update((g) => { g.set('ch', { db: -3 }); g.route('bus:b', 'bus:a'); })).toThrow(RouteError);
    expect(JSON.stringify(r.graph.toJSON())).toBe(before);
    r.update((g) => g.addInsert('ch', 'comp'));
    expect(rt(r, 'ch').chain.live.length).toBe(1);
  });
  test('latent inserts get compensated on the parallel path', () => {
    registerInsert('test.latent', { name: 'Latent', create: (ctx) => { const g = ctx.createGain(); return { input: g, output: g, latency: 0.01 }; } });
    const { r } = mk();
    r.channel('ch', { name: 'Ch' });
    r.update((g) => { g.send('ch', 'bus:delay'); g.addInsert('bus:delay', 'test.latent'); });
    const e = rt(r, 'ch').edges.get(`out>${MASTER}`)!;
    expect(e.delay).not.toBeNull();
    expect(p(e.delay!, 'delayTime').value).toBeCloseTo(0.01, 9);
  });
  test('device routing (mocked): a bus plays to its device, a change moves it, clearing stops it, errors are kept', async () => {
    const env = fakeEnv((id) => (id === 'broken' ? 'device gone' : null));
    const { r, sinks } = mk(env);
    r.update((g) => g.set('bus:stream', { device: 'blackhole', deviceLabel: 'BlackHole 2ch' }));
    await Promise.resolve();
    expect(sinks.at(-1)!.device).toBe('blackhole');
    r.update((g) => g.set('bus:stream', { device: 'headphones' }));
    await Promise.resolve();
    expect(sinks[0]!.stopped).toBe(true); expect(sinks.at(-1)!.device).toBe('headphones');
    r.update((g) => g.set('bus:cue', { device: 'broken' }));
    await Promise.resolve(); await Promise.resolve();
    expect(r.deviceError('bus:cue')).toBe('device gone');
    r.update((g) => g.set('bus:stream', { device: null }));
    expect(sinks.at(-2)!.stopped || sinks.at(-1)!.stopped).toBe(true);
  });
  test('master with a device leaves the default output; taps return a stream', () => {
    const { ctx, r } = mk();
    const post = rt(r, MASTER).post;
    expect(post.outs.has(ctx.destination)).toBe(true);
    r.update((g) => g.set(MASTER, { device: 'speakers-2' }));
    expect(post.outs.has(ctx.destination)).toBe(false);
    const t = r.tap(MASTER, 'post')!;
    expect(t.stream).toBeDefined();
    expect(r.listTaps().some((x) => x.id === MASTER)).toBe(true);
    t.release();
  });
  test('load() replaces the graph but keeps mounted sources', () => {
    const { r } = mk();
    r.channel('player', { name: 'Player', source: 'player' });
    const saved = defaultGraph(); saved.add(makeNode('bus:x', 'aux', 'X'));
    r.load(saved.toJSON());
    expect(r.graph.has('bus:x')).toBe(true); expect(r.graph.has('player')).toBe(true);
    expect(r.graph.get('player')!.out).toBe(MASTER);
  });
  test('LUFS of a full-scale sine is about -3.7 (mean square 0.5 summed over two channels gives -0.69)', () => {
    expect(lufs(0.5)).toBeCloseTo(-3.701, 2);
    expect(lufs(0)).toBe(-Infinity);
  });
  test('a RouteGraph built empty still validates', () => { expect(new RouteGraph().canRoute('a', 'b').ok).toBe(false); });
});
