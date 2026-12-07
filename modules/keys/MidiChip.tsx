// The MIDI chip for the top of every synth page (maia-ui MidiStatusChip on the global MIDI setting): "MIDI: KeyStep
// · ch 1" with a dot per note, "Turn on MIDI" when off (one press turns it on), "Connect a MIDI keyboard" when nothing
// is plugged in. Pressing it opens the MIDI settings (MidiPreferences) in a small dialog.
import { useState } from 'react';
import { Dialog, MidiStatusChip, PillButton } from 'maia-ui';
import { chipState, midiHub } from './midiHub';
import { channelFor, inputWords } from './midiSettings';
import { MidiPreferences, useMidiTick } from './MidiPreferences';
import { useMidiSnapshot } from './useMidiInput';

export function MidiChip({ scope, scopeName, className }: { scope?: string; scopeName?: string; className?: string }) {
  const snap = useMidiSnapshot();
  const [open, setOpen] = useState(false);
  const state = chipState(snap);
  const now = useMidiTick(state === 'on', 60);
  const press = () => { if (state === 'off') void midiHub().enable(); setOpen(true); };
  return (
    <>
      <MidiStatusChip className={className} state={state} device={inputWords(snap.settings, snap.devices)} channel={channelFor(snap.settings, scope)}
        active={now - snap.lastNote < 140} onClick={press} />
      <Dialog open={open} title="MIDI" onClose={() => setOpen(false)} closeButton width={440}
        actions={<PillButton onClick={() => setOpen(false)}>Done</PillButton>}>
        <MidiPreferences scope={scope} scopeName={scopeName} />
      </Dialog>
    </>
  );
}
