// Offers punup to the bus (modules/bus) as the insert type 'mess.punup'. The live insert the router makes is the one
// the panel drives: store.ts finds it with routing().inserts(target).
import { registerInsert } from '../bus/inserts';
import { createPunupNode } from './node';

registerInsert('mess.punup', { name: 'punup (performance FX)', create: (ctx) => createPunupNode(ctx) });
