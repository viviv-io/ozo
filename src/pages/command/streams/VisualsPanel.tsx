// Compact visual control center for Streams: auto-cut / stutter / rotate looks with autopilot "change often".
// Full mixer + split dissect lives on Ozomatic (#/ozomatic); this steers the live stream picture.
import { useCallback, useEffect, useRef, useState } from 'react';
import { PillButton, Select, Toggle, useComfort } from 'maia-ui';
import { get, post, toast } from '../../../api';
import type { LookRow } from '../../../../modules/broadcast/looks';
import {
  CHANGE_OFTEN_AUTOPILOT, emptyVisualPilot, stepVisualPilot, visualSummary, type VisualCutMode, type VisualPilotState,
} from '../../../../modules/ozomatic/visualPilot';
import { CockpitSection } from './Section';
import './visuals.css';

const MODE_OPTS: { value: VisualCutMode; label: string }[] = [
  { value: 'cut', label: 'Auto cut' },
  { value: 'stutter', label: 'Stutter' },
  { value: 'rotate', label: 'Rotation' },
];

export function VisualsPanel({ streamId, currentLook }: { streamId: string | null; currentLook: string | null }) {
  const { state: comfort } = useComfort();
  const [pool, setPool] = useState<{ id: string; name: string }[]>([]);
  const [pilot, setPilot] = useState<VisualPilotState>(() => emptyVisualPilot());
  const pilotRef = useRef(pilot);
  pilotRef.current = pilot;
  const streamRef = useRef(streamId);
  streamRef.current = streamId;

  useEffect(() => {
    void get<{ looks: LookRow[] }>('/api/broadcast/looks').then((r) => {
      const on = r.looks.filter((l) => l.onAir).map((l) => ({ id: l.id, name: l.name }));
      setPool(on);
      setPilot((p) => ({ ...p, pool: on.map((l) => l.id), current: currentLook }));
    }).catch(() => {});
  }, [currentLook]);

  const setLook = useCallback(async (look: string | null) => {
    const id = streamRef.current;
    if (!id) { toast('No stream to steer', 'error'); return; }
    try {
      await post(`/api/streams/${id}/set`, { look });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not set look', 'error');
    }
  }, []);

  useEffect(() => {
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const cur = pilotRef.current;
      if (!cur.on) return;
      const { state, look, changed } = stepVisualPilot(cur, { dt, reduceMotion: comfort.reduceMotion });
      if (state !== cur) {
        pilotRef.current = state;
        setPilot(state);
      }
      if (changed && look !== undefined) void setLook(look);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [comfort.reduceMotion, setLook]);

  const changeOften = async () => {
    try {
      await post('/api/broadcast/autopilot', { ...CHANGE_OFTEN_AUTOPILOT });
      await post('/api/broadcast/autopilot/engage', {});
      const next = {
        ...emptyVisualPilot(pool.map((l) => l.id), currentLook),
        on: true,
        mode: 'cut' as const,
        everySec: 6,
      };
      setPilot(next);
      toast('Visuals + autopilot: change often');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Autopilot not answering', 'error');
    }
  };

  const cutNow = (id: string) => {
    setPilot((p) => ({ ...p, current: id, since: 0, stutterLeft: 0, mode: p.mode === 'stutter' ? 'cut' : p.mode }));
    void setLook(id);
  };

  return (
    <CockpitSection id="visuals" title="Visuals" meta={visualSummary(pilot)} defaultOpen>
      <div className="vz-compact">
        <p className="dim vz-line">Stream picture control — auto-cut and stutter looks; split dissect is on Ozomatic.</p>
        <div className="vz-row">
          <Toggle
            label="Auto visuals"
            description="Cuts through on-air looks while the stream runs"
            checked={pilot.on}
            onChange={(on) => setPilot((p) => ({ ...p, on, since: 0 }))}
          />
          <Select
            label="Mode"
            value={pilot.mode}
            options={MODE_OPTS}
            onChange={(mode) => setPilot((p) => ({
              ...p,
              mode: mode as VisualCutMode,
              stutterLeft: mode === 'stutter' ? Math.max(p.stutterLeft, 4) : 0,
              since: 0,
            }))}
          />
        </div>
        <div className="vz-row">
          <PillButton size="sm" onClick={() => void changeOften()}>Change often</PillButton>
          <PillButton size="sm" onClick={() => { location.hash = '#/ozomatic'; }}>Ozomatic</PillButton>
          <span className="dim vz-chip">{pilot.current ? (pool.find((l) => l.id === pilot.current)?.name ?? pilot.current) : 'Rotation'}</span>
        </div>
        <div className="vz-cuts" role="list" aria-label="On-air looks">
          {pool.length === 0 && <p className="dim">No on-air looks yet — open the Picture look list.</p>}
          {pool.slice(0, 12).map((l) => (
            <button
              key={l.id}
              type="button"
              role="listitem"
              className="vz-cut"
              data-on={pilot.current === l.id ? '' : undefined}
              onClick={() => cutNow(l.id)}
              title={l.name}
            >
              {l.name}
            </button>
          ))}
        </div>
      </div>
    </CockpitSection>
  );
}
