// Offers kerek (the FX rack) to the mixer's insert slots and aux returns (modules/bus) as type 'fx.rack'. Import this
// file once from the page that hosts the bus; the state passed in is a RackState (or nothing for an empty rack, or
// { stage: true } for nobon's stage rack and macros).
import { registerInsert } from '../bus/inserts';
import { createRackNode } from './node';
import type { RackState } from './rack';

registerInsert('fx.rack', {
  name: 'kerek FX rack',
  create(ctx, state) {
    const s = state as (RackState & { stage?: never }) | { stage: true } | undefined;
    if (s && 'stage' in s && s.stage) { const n = createRackNode(ctx); n.useStage(); return n; }
    return createRackNode(ctx, { rack: s as RackState | undefined });
  },
});
