// Compact visual control for Streams: auto-cut / stutter / rotate looks with autopilot "change often".
// Flat like the Queued pane (no nested CockpitSection / card wrapper) — the TileLayout pane is the only chrome.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Chip, ChipRow, PillButton, Select, Toggle, Tooltip, useComfort } from 'maia-ui';
import { get, post, toast } from '../../../api';
import type { LookRow } from '../../../../modules/broadcast/looks';
import {
  CHANGE_OFTEN_AUTOPILOT, emptyVisualPilot, holdWords, stepVisualPilot, visualSummary, type VisualCutMode, type VisualPilotState,
} from '../../../../modules/ozomatic/visualPilot';
import './visuals.css';

/** How long one look holds before the next. 8s is the short end; the rest let a shader sit. */
const HOLDS = [8, 15, 30, 60, 120, 240, 480, 960] as const;
const HOLD_KEY = 'ozo.streams.visuals:hold';
function readHold(): number {
  try {
    const n = Number(localStorage.getItem(HOLD_KEY));
    return Number.isFinite(n) && n >= 4 && n <= 3600 ? Math.round(n) : 8;
  } catch { return 8; }
}

const MODE_OPTS: { value: VisualCutMode; label: string }[] = [
  { value: 'cut', label: 'Auto cut' },
  { value: 'stutter', label: 'Stutter' },
  { value: 'rotate', label: 'Rotation' },
];

/** Never put chrome voxel garden in the cut pool — hand-pick only (streams latch fix). */
const isChromeLook = (id: string) => id === 'voxel-chrome' || id === 'folof:voxel-chrome' || /chrome.?voxel/i.test(id);

export function VisualsPanel({ streamId, currentLook }: { streamId: string | null; currentLook: string | null }) {
  const { state: comfort } = useComfort();
  const [pool, setPool] = useState<{ id: string; name: string }[]>([]);
  const [pilot, setPilot] = useState<VisualPilotState>(() => ({ ...emptyVisualPilot(), everySec: readHold() }));
  const pilotRef = useRef(pilot);
  pilotRef.current = pilot;
  const streamRef = useRef(streamId);
  streamRef.current = streamId;

  useEffect(() => {
    void get<{ looks: LookRow[] }>('/api/broadcast/looks').then((r) => {
      const on = r.looks.filter((l) => l.onAir && !isChromeLook(l.id)).map((l) => ({ id: l.id, name: l.name }));
      setPool(on);
      setPilot((p) => ({ ...p, pool: on.map((l) => l.id), current: currentLook && !isChromeLook(currentLook) ? currentLook : p.current }));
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
      const ids = pool.map((l) => l.id).filter((id) => !isChromeLook(id));
      const next = {
        ...emptyVisualPilot(ids, currentLook && !isChromeLook(currentLook) ? currentLook : null),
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

  const currentName = pilot.current ? (pool.find((l) => l.id === pilot.current)?.name ?? pilot.current) : 'Rotation';

  return (
    <div className="st-visuals" data-section="visuals" id="cockpit-visuals">
      <div className="st-visuals-head">
        <b className="st-visuals-title">Visuals</b>
        <span className="dim st-visuals-meta">{visualSummary(pilot)} · {currentName}</span>
      </div>
      <div className="vz-compact">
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
        <p className="dim vz-hold-label">Hold each look</p>
        <ChipRow>
          {HOLDS.map((n) => (
            <Chip key={n} label={holdWords(n)} active={pilot.everySec === n} onClick={() => {
              setPilot((p) => ({ ...p, everySec: n }));
              try { localStorage.setItem(HOLD_KEY, String(n)); } catch { /* private mode */ }
            }} />
          ))}
        </ChipRow>
        <div className="vz-row">
          <Tooltip content="Engage autopilot now with short holds — folof and looks move often">
            <PillButton size="sm" onClick={() => void changeOften()}>Change often</PillButton>
          </Tooltip>
          <Tooltip content="Open Ozomatic for the full look mixer and split dissect">
            <PillButton size="sm" onClick={() => { location.hash = '#/ozomatic'; }}>Ozomatic</PillButton>
          </Tooltip>
        </div>
        <div className="vz-cuts" role="list" aria-label="On-air looks">
          {pool.length === 0 && <p className="dim">No on-air looks yet — open the Picture look list.</p>}
          {pool.slice(0, 8).map((l) => (
            <Tooltip key={l.id} content={`Cut to ${l.name} now`} side="bottom">
              <button
                type="button"
                role="listitem"
                className="vz-cut"
                data-on={pilot.current === l.id ? '' : undefined}
                onClick={() => cutNow(l.id)}
                aria-label={l.name}
              >
                {l.name}
              </button>
            </Tooltip>
          ))}
        </div>
      </div>
    </div>
  );
}
