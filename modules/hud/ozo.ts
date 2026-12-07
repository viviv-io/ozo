// ozo's hookup for the HUD: the bus's shared context (only once routing has started; the HUD never starts audio) and
// its meters. The rest of the HUD knows nothing of ozo.
import { CpuMeter, LoudnessMeter, routing, routingStarted } from '../bus';
import type { BusHooks } from './probes';

const G = globalThis as { __ozoHudLoud?: { router: unknown; meter: LoudnessMeter } };

export const ozoBus: BusHooks = {
  context: () => (routingStarted() ? routing().ctx : null),
  meter: (ctx) => new CpuMeter(ctx),
  loudness: () => {
    if (!routingStarted()) return null;
    const r = routing();
    if (G.__ozoHudLoud?.router !== r) G.__ozoHudLoud = { router: r, meter: new LoudnessMeter(r) };
    return G.__ozoHudLoud.meter;
  },
};
