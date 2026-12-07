// ozo's Generate page (route /generate): the Generate view inside the shell, with the shell's Holo on the generator's signal.
import { useCallback } from 'react';
import { setHoloSignal } from '../../src/ui/HoloLayer';
import type { Generator } from './generator';
import { GenerateView } from './GenerateView';

export default function GeneratePage() {
  const hook = useCallback((g: Generator | null) => setHoloSignal(g ? () => g.signal() : null), []);
  return <GenerateView onGenerator={hook} />;
}
