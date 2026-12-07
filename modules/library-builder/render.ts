// bilib's renderer (browser only): one ItemSpec into an OfflineAudioContext, played by the engine it names, as fast
// as the machine can. The audio thread renders; finishing, measuring and encoding run in a Worker (worker.ts).
//
// Deterministic by seed: before the engine loads, a tiny worklet module replaces Math.random in the context's
// AudioWorkletGlobalScope with a generator seeded from the spec, and the page's Math.random is swapped the same way
// for the length of the render (engines that build noise tables on the main thread). Notes land on exact frames.
import type { EngineFactory, HostEngine } from '../generate/voices/host';
import { INSTRUMENTS } from '../instruments/registry';
import type { SynthEngine } from '../synths/engine/types';
import { fromUnit, toUnit } from '../synths/engine/types';
import { hash32, unit } from '../sequencer/rng';
import type { Audio } from './measure';
import type { ItemSpec } from './types';

export const SR = 48000;

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** The worklet-side seed: Math.random in this context's worklet scope, from `seed`. */
function seedModuleUrl(seed: number): string {
  const src = `{let a=${seed >>> 0};Math.random=function(){a=(a+0x6d2b79f5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};}`;
  return URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
}

/** Nudge an engine's continuous params from its preset by up to `amount` of their range (seeded). Leaves choices,
 *  volume, voice counts and models alone so a variation stays the same kind of sound. */
export function nudge(e: Pick<SynthEngine, 'params' | 'getParam' | 'setParam'>, amount: number, seed: number): void {
  if (amount <= 0) return;
  e.params.forEach((p, i) => {
    if (p.options || /volume|voices|model|level|gain|out|mix\.|master/i.test(p.id)) return;
    if (unit(seed, i, 1) > 0.4) return;
    const u = toUnit(p, e.getParam(p.id)) + (unit(seed, i, 2) - 0.5) * amount;
    e.setParam(p.id, fromUnit(p, Math.min(1, Math.max(0, u))));
  });
}

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Render one spec to raw stereo (before finishing). */
export async function renderRaw(s: ItemSpec): Promise<Audio> {
  const tail = s.finish === 'loop' ? 2.5 : s.finish === 'bed' ? 0.5 : 0.5;
  const length = Math.ceil((s.seconds + tail) * SR);
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: SR });
  // An offline context can't be resumed before it starts; engines call resume() on start, so make it a no-op.
  (ctx as unknown as { resume: () => Promise<void> }).resume = () => Promise.resolve();
  const seedUrl = seedModuleUrl(hash32(s.seed, 0x5eed));
  await ctx.audioWorklet.addModule(seedUrl);
  URL.revokeObjectURL(seedUrl);
  const out = ctx.createGain();
  out.connect(ctx.destination);
  const real = Math.random;
  Math.random = mulberry(hash32(s.seed, 0xa11));
  try {
    if (s.engine === 'drums') await drums(ctx, out, s);
    else if (s.engine === 'vox' || s.engine === 'chip') await hosted(ctx, out, s);
    else await synth(ctx, out, s);
    await settle(250); // worklet messages land before the render races ahead
    const buf = await ctx.startRendering();
    return { left: buf.getChannelData(0).slice(), right: buf.getChannelData(buf.numberOfChannels > 1 ? 1 : 0).slice(), sampleRate: SR };
  } finally { Math.random = real; }
}

/** Engines with hostIn: the SynthEngine contract with timed notes. */
async function synth(ctx: OfflineAudioContext, out: AudioNode, s: ItemSpec): Promise<void> {
  const def = INSTRUMENTS.find((d) => d.id === s.engine);
  if (!def) throw new Error(`no engine ${s.engine}`);
  const e = (await def.load()) as SynthEngine & { hostIn?(c: AudioContext, d: AudioNode): void; run?(on: boolean): void };
  if (!e.hostIn) throw new Error(`${def.name} can't render offline yet`);
  e.hostIn(ctx as unknown as AudioContext, out);
  e.loadPreset(s.preset);
  nudge(e, s.vary, s.seed);
  e.start();
  await e.ready;
  if (s.bed && e.run) { e.run(true); return; }
  for (const n of s.notes) { e.noteOn(n.note, n.vel, n.t + 0.005); e.noteOff(n.note, n.t + 0.005 + n.dur); }
}

/** tumut: its own worklet, its kit's voice values, hits on exact frames. */
async function drums(ctx: OfflineAudioContext, out: AudioNode, s: ItemSpec): Promise<void> {
  const [{ KITS }, { PARAMS, VOICE_IDS, voiceValues }, { GM_NOTES }, { Master }, { defaults, fit }] = await Promise.all([
    import('../synths/drums/kits'), import('../synths/drums/params'), import('../synths/drums/gm'), import('../synths/engine/master'), import('../synths/engine/types'),
  ]);
  const kit = KITS.find((k) => k.name === s.preset) ?? KITS[0]!;
  const values: Record<string, number> = { ...defaults(PARAMS), ...kit.values };
  const fake = { params: PARAMS, getParam: (id: string) => values[id]!, setParam: (id: string, v: number) => { const p = PARAMS.find((x) => x.id === id); if (p) values[id] = fit(p, v); } };
  nudge(fake, s.vary, s.seed);
  const master = new Master(ctx as unknown as AudioContext, 0.7, out);
  await ctx.audioWorklet.addModule(new URL('../synths/drums/processor.js', import.meta.url).href);
  const node = new AudioWorkletNode(ctx, 'drum-core', { numberOfInputs: 0, outputChannelCount: [2] });
  node.connect(master.input);
  VOICE_IDS.forEach((v, i) => node.port.postMessage({ type: 'params', voice: i, p: voiceValues(values, v) }));
  node.port.postMessage({ type: 'mix', drive: values['mix.drive'], crush: values['mix.crush'], model: values['mix.model'] });
  for (const n of s.notes) {
    const v = GM_NOTES[n.note];
    if (v) node.port.postMessage({ type: 'hit', frame: Math.round((n.t + 0.005) * SR), voice: VOICE_IDS.indexOf(v), vel: n.vel });
  }
}

/** vovov and pipip through Generate's timed hosts (the same ones Generate plays live). */
async function hosted(ctx: OfflineAudioContext, out: AudioNode, s: ItemSpec): Promise<void> {
  const { factory } = (await import('../generate/voices/engines')) as { factory: EngineFactory };
  const e: HostEngine = factory.engine(s.engine as 'vox' | 'chip', ctx, out, { voices: 4, part: s.engine === 'vox' ? 'vocal' : 'lead' });
  await e.ready;
  e.setPreset(s.preset);
  if (s.engine === 'vox') {
    e.setStack?.(2);
    if (s.voxPattern) { e.setMode?.('pattern'); e.setTempo?.(s.tempo ?? 120); }
  }
  for (const n of s.notes) { e.noteOnAt(n.note, n.vel, n.t + 0.005); e.noteOffAt(n.note, n.t + 0.005 + n.dur); }
  e.pump?.(s.seconds + 3);
}
