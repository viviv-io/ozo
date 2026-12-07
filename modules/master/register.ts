// ozo only (not copied to the sites): offers balab to the bus's insert slots as type 'master.balab', so any bus (the
// main out, a stream mix) can end in the demo master chain. The insert is made at once; balab's worklet loads behind
// it and the slot passes nothing until then (a few milliseconds), so it never sounds unprocessed.
import { registerInsert } from '../bus/inserts';
import { createBalab, type Balab, type BalabOptions } from './balab';

registerInsert('master.balab', {
  name: 'Master (balab)',
  create(ctx, state) {
    const o = (state ?? {}) as BalabOptions;
    const input = ctx.createGain(), output = ctx.createGain();
    let b: Balab | null = null, gone = false;
    void createBalab(ctx, { volume: 1, ...o }).then((m) => {
      if (gone) { m.dispose(); return; }
      b = m; input.connect(m.input); m.output.connect(output); m.fadeIn(0.05);
    });
    return {
      input, output, latency: (Math.round(0.004 * ctx.sampleRate) + 7) / ctx.sampleRate, tail: 0.01,
      dispose() { gone = true; input.disconnect(); output.disconnect(); b?.dispose(); },
    };
  },
});
