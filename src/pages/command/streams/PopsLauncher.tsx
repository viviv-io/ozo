// The cockpit's Pops launcher: the pops worth having beside a live stream, one button each (it opens or closes the pop
// in ozo's one dock deck, the same as fetef's "Open the … pop"), and the pops panel for every other one. A pop shows
// only once it is registered (the shell, or starfield's StationPops, registers them), so the list fills in as they load.
import { useSyncExternalStore } from 'react';
import { PillButton } from 'maia-ui';
import { Glyph } from '../../../ui/glyphs';
import { ozoDock } from '../../../../modules/dock/ozo';
import { pops } from '../../../../modules/pops/registry';
import { popsPanel } from '../../../../modules/pops/PopsPanel';
import { jumpToSection } from './Section';

/** The stream's pops, in this order: punup (the mess tool), Capture, the folof look, the analog filter, kekek, lopol, the radio. */
export const STREAM_POPS = ['mess', 'capture', 'folof', 'fx-analogfilter', 'kekek', 'lopol', 'radio'] as const;

export function PopsLauncher() {
  useSyncExternalStore(pops.subscribe, pops.version, pops.version);
  const deck = ozoDock();
  const d = useSyncExternalStore(deck.subscribe, deck.get, deck.get);
  const lib = pops.library();
  const shown = STREAM_POPS.map((id) => lib.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p);
  void d;
  return (
    <div className="ck-pops">
      {shown.length === 0 ? <p className="dim">Loading the pops…</p> : (
        <div className="ck-pops-row" role="group" aria-label="Pops">
          {shown.map((p) => {
            const open = deck.item(p.id).open;
            return <PillButton key={p.id} size="sm" pressed={open} title={`${open ? 'Close' : 'Open'} the ${p.title} pop: ${p.line}`} onClick={() => deck.toggle(p.id)}><Glyph name={p.glyph ?? 'pop'} size={12} /> {p.title}</PillButton>;
          })}
        </div>
      )}
      <div className="ck-pops-row">
        {/* beleb, the dynamic EQ, isn't a pop (it has no pop registration): on the stream it lives in the EQ section and on
            each mixer strip, so this opens that. */}
        <PillButton size="sm" onClick={() => jumpToSection('eq')} title="beleb, the dynamic EQ: the stream's master and each engine's strip"><Glyph name="mixer" size={12} /> beleb EQ</PillButton>
        <PillButton size="sm" onClick={() => popsPanel().toggle()}>All pops…</PillButton>
        <PillButton size="sm" onClick={() => deck.toggleAll()} title="Hide or show every pop (H)">Hide or show all</PillButton>
      </div>
      <p className="dim ck-note">Pops play through this window's own sound, not the stream's.</p>
    </div>
  );
}
