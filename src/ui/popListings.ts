// The pops with their own DockWindow (not rendered by PopsMount), listed in the pops panel beside the registry's
// (7 Dec 2026: their rail chips moved into the panel, each with a glyph and its key). Imported by the shell's helpers
// (src/ui/Helpers.tsx) and by starfield's pops (src/command-station/StationPops.tsx), so both list the same.
import { pops } from '../../modules/pops/registry';
import { CAPTURE_DOCK_ID } from '../../modules/capture/CaptureDock';
import { PUNUP_ID } from '../../modules/mess/Panel';
import { LOPOL_DOCK_ID } from '../../modules/lopol/LopolDock';

pops.listing({ id: CAPTURE_DOCK_ID, title: 'Capture', line: "The look-back buffer: its waveform, meter and Capture button", glyph: 'capture', command: 'capture.dock', keywords: ['record', 'look-back', 'buffer'] });
pops.listing({ id: PUNUP_ID, title: 'punup', line: 'Hold a pad to punch an effect into whatever is playing', glyph: 'punup', command: 'mess.toggle', keywords: ['mess', 'stutter', 'punch-in', 'nobon'] });
pops.listing({ id: LOPOL_DOCK_ID, title: 'lopol', line: 'The loop station: 4 to 8 loop tracks as rings', glyph: 'loop', command: 'lopol.dock', keywords: ['loop', 'looper', 'station'] });
