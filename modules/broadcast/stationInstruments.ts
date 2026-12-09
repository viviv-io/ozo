// What a station plays before the cockpit overrides it (9 Dec 2026: "changing stations should change the instruments
// back to what that station has as default"). The current stop's genre picks the lead, the pad and which layers
// exist; the patch clears a forced lead and any blocked voices so that pick is the one that sounds.
import { blendAt, lead, type PadEngine } from '../ozo-fm/genres';
import { pickLead, type LeadEngine } from '../ozo-fm/leadPick';
import { stopPoint } from '../ozo-fm/playlists';
import { positionAt, stationById, stationSchedule } from '../ozo-fm/stations';
import { DEFAULT_ROLE_ENGINE, ENGINE_DEFAULT_LEVEL, ENGINES, defaultSound, type EngineId, type MidiRole } from './sound';

const LEAD_STRIP: Record<LeadEngine, EngineId> = { fm: 'ziriz', 'three-osc': 'wawaw', wavetable: 'tabat', additive: 'humuh' };

/** Mixer roles, layers and strips for the station playing at `now`. Null when it isn't a synced station. */
export function stationInstrumentPatch(id: string, now = Date.now()): Record<string, unknown> | null {
  const sched = stationSchedule(id), st = stationById(id);
  if (!sched || st?.seed === undefined) return null;
  const at = stopPoint(positionAt(sched, now).slot.stop) ?? { x: 0.5, y: 0.5 };
  const blend = blendAt(at), g = lead(blend);
  const voice = pickLead(blend, st.seed);
  const leadStrip: EngineId = voice ? LEAD_STRIP[voice.engine] : 'pipip';
  const pad: PadEngine = g.padEngine;
  const roles: Record<MidiRole, EngineId> = {
    ...DEFAULT_ROLE_ENGINE,
    lead: leadStrip,
    chords: pad,
    arps: leadStrip,
    bass: g.bass === 'chip' ? 'pipip' : 'wubuw',
  };
  const d = defaultSound();
  return {
    roles,
    lead: null,
    leadBlocked: [],
    vovov: { amount: g.voice ? 0.8 : d.vovov.amount, style: null },
    layers: {
      lead: { on: true, level: 1 },
      arps: { on: true, level: 1 },
      bass: { on: true, level: 1 },
      pad: { on: g.pad > 0.05, level: 1 },
      drums: { on: g.drums !== 'none', level: 1 },
    },
    engines: Object.fromEntries(ENGINES.map((e) => [e.id, { on: true, level: ENGINE_DEFAULT_LEVEL[e.id] ?? 1 }])),
  };
}

/** Instruments for the stream's own mix (tuned to no station): the cockpit defaults, not the last station's. */
export function ownMixInstruments(): Record<string, unknown> {
  const d = defaultSound();
  return { roles: d.roles, lead: d.lead, leadBlocked: [], vovov: d.vovov, layers: d.layers, engines: d.engines };
}
