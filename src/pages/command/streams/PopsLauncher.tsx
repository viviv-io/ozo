// The cockpit's Pops launcher: the pops worth having beside a live stream, one button each (it opens or closes the pop
// in ozo's one dock deck, the same as fetef's "Open the … pop"), and the pops panel for every other one. A pop shows
// only once it is registered (the shell, or starfield's StationPops, registers them), so the list fills in as they load.
// Effect pops in STREAM_POPS (e.g. fx-analogfilter) also drag onto mixer strips — same session as PopsRail.
import { useSyncExternalStore } from 'react';
import { PillButton, Tooltip } from 'maia-ui';
import { Glyph } from '../../../ui/glyphs';
import { ozoDock } from '../../../../modules/dock/ozo';
import { pops } from '../../../../modules/pops/registry';
import { popsPanel } from '../../../../modules/pops/PopsPanel';
import { jumpToSection } from './Section';
import { beginFxDrag, effectTypeOfPop, endFxDrag, PopsRail } from './PopsRail';
import type { StreamSound } from '../../../../modules/broadcast/sound';
import type { SoundPatch } from './useSound';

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
      <header className="ck-pops-col-head">
        <b>Open a pop</b>
        <p className="dim">These play in this window, not on the stream. punup and Capture open their tools.</p>
      </header>
      {shown.length === 0 ? <p className="dim">Loading the pops…</p> : (
        <div className="ck-pops-row" role="group" aria-label="Pops">
          {shown.map((p) => {
            const open = deck.item(p.id).open;
            const fxType = effectTypeOfPop(p.id);
            const tip = fxType
              ? `${p.title}: drag onto a strip with an FX bus, or click to ${open ? 'close' : 'open'} the pop`
              : `${open ? 'Close' : 'Open'} the ${p.title} pop: ${p.line}`;
            return (
              <Tooltip key={p.id} content={tip} side="top">
                <PillButton
                  size="sm"
                  pressed={open}
                  title={tip}
                  draggable={!!fxType}
                  className={fxType ? 'ck-pops-fx-drag' : undefined}
                  onDragStart={fxType ? (ev) => beginFxDrag(fxType, ev.dataTransfer) : undefined}
                  onDragEnd={fxType ? () => endFxDrag() : undefined}
                  onClick={() => deck.toggle(p.id)}
                >
                  <Glyph name={p.glyph ?? 'pop'} size={12} /> {p.title}
                </PillButton>
              </Tooltip>
            );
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
    </div>
  );
}

/** Strip effects beside the window pops, so the two lists are columns instead of one stack with notes between them. */
export function PopsBoard({ s, change }: { s: StreamSound; change: (p: SoundPatch) => void }) {
  return (
    <div className="ck-pops-board">
      <PopsRail s={s} change={change} />
      <PopsLauncher />
    </div>
  );
}
