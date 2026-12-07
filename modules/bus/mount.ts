// Mounting existing sources on the routing core, behind the bus flag (flag.ts). Each helper is the whole migration
// for its source, so the source's own file only gains one call.
import { busRouted } from './flag';
import { routing } from './router';

interface GenLike {
  play(): Promise<void>;
  stop(): void;
  dispose(): void;
  readonly flow: { readonly analyserNode: AnalyserNode | null; readonly audioContext: AudioContext | null };
}

/** Options for a Generator that plays into the routing core: the shared context (undefined when the flag is off). */
export function generateContext(): (() => AudioContext) | undefined {
  return busRouted() ? () => routing().ctx : undefined;
}

/**
 * Generate on the bus: after its first play, its output (the analyser after its compressor, which goes to the
 * speakers) is moved into the `generate` channel, the way the broadcast moves it into a deck. Its dispose would close
 * the AudioContext it was given, so on the bus dispose only stops and unplugs (the shared context stays open).
 */
export function mountGenerate<G extends GenLike>(gen: G): G {
  const r = routing();
  if (gen.flow.audioContext && gen.flow.audioContext !== r.ctx) return gen; // made before the flag: leave it
  const play = gen.play.bind(gen);
  let moved = false;
  gen.play = async () => {
    await play();
    const an = gen.flow.analyserNode;
    if (an && !moved) { an.disconnect(); an.connect(r.channel('generate', { name: 'Generate', source: 'generate' }).input); moved = true; }
  };
  gen.dispose = () => { gen.stop(); gen.flow.analyserNode?.disconnect(); r.remove('generate'); };
  return gen;
}

export { busRouted };
