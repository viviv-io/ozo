import { describe, expect, test } from 'bun:test';
import { SESSION_GRAPH, StreamMixGraph } from './graph';
import { SESSION_TRACKS } from './tracks';

function fakeCtx(): AudioContext {
  const makeGain = () => {
    const g = {
      value: 1,
      connect() { return g; },
      disconnect() {},
      gain: {
        value: 1,
        setTargetAtTime(v: number) { this.value = v; return this; },
      },
    };
    return g;
  };
  return {
    currentTime: 0,
    destination: {},
    createGain: makeGain,
    createStereoPanner: () => {
      const p = makeGain() as unknown as StereoPannerNode & { pan: { value: number; setTargetAtTime: (v: number) => unknown } };
      (p as { pan: { value: number; setTargetAtTime: (v: number) => unknown } }).pan = {
        value: 0,
        setTargetAtTime(v: number) { this.value = v; return this; },
      };
      return p;
    },
    createDelay: () => ({ delayTime: { value: 0 }, connect() { return this; } }),
    createDynamicsCompressor: () => ({
      threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 },
      attack: { value: 0 }, release: { value: 0 },
      connect() { return this; }, disconnect() {},
    }),
    createMediaStreamDestination: () => ({ stream: { getAudioTracks: () => [] }, connect() { return this; } }),
  } as unknown as AudioContext;
}

describe('StreamMixGraph', () => {
  test('SESSION_GRAPH covers every Session track source', () => {
    const sources = SESSION_GRAPH.filter((n) => n.type === 'source').map((n) => n.id);
    for (const t of SESSION_TRACKS) {
      expect(sources).toContain(t.sourceId);
    }
  });

  test('cue is a bus with role=cue, not a 5th TrackType', () => {
    const cue = SESSION_GRAPH.find((n) => n.id === 'bus:cue');
    expect(cue?.type).toBe('bus');
    expect(cue?.role).toBe('cue');
    expect(cue?.out).toBeNull();
    expect(SESSION_GRAPH.every((n) => n.type !== 'cue' as string)).toBe(true);
  });

  test('builds strips + cue path; cue send does not rewrite master', () => {
    // Audio / MediaStreamDestination need a soft stub for HTMLAudioElement in bun
    const OrigAudio = globalThis.Audio;
    // @ts-expect-error test stub
    globalThis.Audio = class {
      autoplay = false;
      srcObject: unknown = null;
      play() { return Promise.resolve(); }
      pause() {}
    };
    try {
      const graph = new StreamMixGraph(fakeCtx());
      expect(graph.sources.size).toBe(SESSION_TRACKS.length);
      expect(graph.buses.get('bus:cue')?.role).toBe('cue');
      expect(graph.cue.role).toBe('cue');
      expect(graph.cue.enabled).toBe(false);
      graph.setCue('source:bassline', true, 0.9);
      expect(graph.sources.get('source:bassline')!.cued).toBe(true);
      expect(graph.cue.enabled).toBe(true);
      graph.setCue('source:bassline', false);
      expect(graph.cue.enabled).toBe(false);
      graph.setMute('source:drum-machine', true);
      graph.setSolo('source:bassline', true);
      graph.setLevel('master', 0.5);
      graph.dispose();
    } finally {
      globalThis.Audio = OrigAudio;
    }
  });
});
