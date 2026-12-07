// Registers one pop per kerek effect (catalog.ts) in the shared pop registry: each opens from fetef (⌘K) as
// "Open the <name> pop" and on any page. The panel code loads the first time any of them opens. Effects another pop
// replaced (catalog.ts REPLACED: Filter and Drive filter, now in rezer's unified analog-filter pop) are left out of
// the list; their old ids open the new pop.
import { pops } from '../pops/registry';
import { FX_POPS, REPLACED, fxPopId } from './catalog';

for (const s of FX_POPS) {
  const into = REPLACED[s.type];
  if (into) { pops.alias(s.id, fxPopId(into)); continue; }
  pops.register({
    id: s.id,
    title: s.title,
    line: s.def.line.replace(/\.$/, ''),
    keywords: ['effect', 'fx', 'kerek', s.type, s.def.name.toLowerCase(), s.family.toLowerCase(),
      ...(s.type === 'analogfilter' ? ['filter', 'ladder', 'moog', 'svf', 'comb', 'formant', 'vowel', 'resonance', 'cutoff', 'drive filter', 'fuzuf', 'zdf'] : [])],
    defaultSide: 'right',
    load: s.type === 'analogfilter' ? () => import('./AnalogPop') : () => import('./FxPop').then((m) => m.popFor(s.type)),
  });
}
