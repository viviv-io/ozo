// Offers beleb (the dynamic EQ) to the bus's insert slots as type 'eq.beleb', with a key input for external
// sidechains. Import this file once from the page that hosts the bus. State: a BelebState (or nothing for a flat EQ).
import { registerInsert } from '../bus/inserts';
import type { BelebState } from './design';
import { createBelebNode } from './node';

registerInsert('eq.beleb', {
  name: 'beleb dynamic EQ',
  keyed: true,
  create(ctx, state) { return createBelebNode(ctx, { state: state as BelebState | undefined }); },
});
