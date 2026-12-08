// Pops inside starfield (8 Dec 2026, the stream cockpit). starfield's entry (StationApp) mounted no DockDeck, PopsMount
// or pops panel, so on its pages no pop could open: the cockpit's Pops launcher and fetef's "Open the … pop" changed the
// deck's saved state and nothing drew. This is the shell's set (src/ui/Helpers.tsx) for starfield: ozo's one deck under
// the same key, every registered pop, Capture, punup, lopol and the pops panel. StationApp loads it on the Streams
// pages only, so the other places stay as light as they were. A pop plays through this window's own audio.
import { DockDeck } from 'maia-ui';
import { DOCK_KEY, POP_COLOURS } from '../../modules/dock/ozo';
import { PopsMount } from '../../modules/pops';
import { PopsPanel, POPS_LIBRARY } from '../../modules/pops/PopsPanel';
import { CaptureDock } from '../../modules/capture/CaptureDock';
import { PunupPop } from '../../modules/mess/Panel';
import { LopolDock } from '../../modules/lopol/LopolDock';
import '../ui/popListings';

export default function StationPops({ page }: { page: string }) {
  return (
    <DockDeck page={page} storageKey={DOCK_KEY} peekLabel="Pops" dissolveColors={POP_COLOURS} library={POPS_LIBRARY}>
      <CaptureDock />
      <PopsMount />
      {/* the pops are in the mixer console's Pops pane on the Streams page: no glyph rail over the page's right edge */}
      <PopsPanel openSheet={() => {}} rail={false} />
      <PunupPop path={page} />
      <LopolDock />
    </DockDeck>
  );
}
