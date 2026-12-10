// Emergency backup listen: manual switch local ↔ backup, station pick (fm.ozo…), editable custom URL.
import { useState } from 'react';
import { PillButton, Select, TextField, Toggle } from 'maia-ui';
import {
  BACKUP_STATIONS,
  DEFAULT_BACKUP_LISTEN_URL,
  openBackupListen,
  readBackupListenUrl,
  readBackupMode,
  readBackupStation,
  resolveBackupListenUrl,
  writeBackupListenUrl,
  writeBackupMode,
  writeBackupStation,
  type BackupMode,
  type BackupStationId,
} from './backupListen';

const STATION_OPTS = BACKUP_STATIONS.map((s) => ({ value: s.id, label: s.label }));

type Props = {
  compact?: boolean;
  /** When switching onto backup, turn local Hear off if the parent knows how. */
  onLocalHear?: (on: boolean) => void | Promise<void>;
};

/** Full controls (monitors / Broadcast) or compact dock opener. */
export function BackupListenControls({ compact = false, onLocalHear }: Props) {
  const [mode, setMode] = useState<BackupMode>(readBackupMode);
  const [station, setStation] = useState<BackupStationId>(readBackupStation);
  const [customUrl, setCustomUrl] = useState(readBackupListenUrl);
  const [draft, setDraft] = useState(customUrl);
  const [edit, setEdit] = useState(false);

  const target = resolveBackupListenUrl(station, customUrl);
  const stationMeta = BACKUP_STATIONS.find((s) => s.id === station);

  const applyStation = (id: BackupStationId) => {
    setStation(writeBackupStation(id));
  };

  const saveCustom = () => {
    const next = writeBackupListenUrl(draft);
    setCustomUrl(next);
    setDraft(next);
    setEdit(false);
    if (station !== 'custom') applyStation('custom');
  };

  const switchMode = async (next: BackupMode) => {
    writeBackupMode(next);
    setMode(next);
    if (next === 'backup') {
      if (onLocalHear) await onLocalHear(false);
      openBackupListen(station, customUrl);
    }
  };

  if (compact) {
    return (
      <button
        type="button"
        className="mon-dock-pop"
        data-backup={mode === 'backup' || undefined}
        onClick={() => { void switchMode(mode === 'backup' ? 'local' : 'backup'); }}
        title={mode === 'backup' ? `On backup — ${target}` : `Switch to backup — ${target}`}
      >
        {mode === 'backup' ? 'Backup on' : 'Backup ↗'}
      </button>
    );
  }

  return (
    <div className="mon-backup" aria-label="Backup listen" data-mode={mode}>
      <Toggle
        label="Use backup"
        description={
          mode === 'backup'
            ? `Listening via backup — ${stationMeta?.label ?? station}`
            : 'Off — local Hear/monitor. Flip on when platforms are not LIVE or Hear is silent.'
        }
        checked={mode === 'backup'}
        onChange={(on) => { void switchMode(on ? 'backup' : 'local'); }}
      />
      <Select
        label="Backup station"
        layout="stack"
        value={station}
        options={STATION_OPTS}
        onChange={(v) => applyStation(v as BackupStationId)}
      />
      <PillButton onClick={() => openBackupListen(station, customUrl)} title={`Open ${target}`}>
        Open backup
      </PillButton>
      <PillButton
        onClick={() => { setDraft(customUrl); setEdit((e) => !e); }}
        title="Edit custom backup URL"
      >
        {edit || station === 'custom' ? (edit ? 'Hide URL' : 'Edit URL') : 'Custom URL'}
      </PillButton>
      {(edit || station === 'custom') && (
        <form
          className="mon-backup-form"
          onSubmit={(e) => { e.preventDefault(); saveCustom(); }}
        >
          <TextField
            label="Backup listen URL"
            value={draft}
            onChange={setDraft}
            placeholder={DEFAULT_BACKUP_LISTEN_URL}
          />
          <PillButton type="submit">Save</PillButton>
          <PillButton
            type="button"
            onClick={() => {
              const next = writeBackupListenUrl(DEFAULT_BACKUP_LISTEN_URL);
              setCustomUrl(next);
              setDraft(next);
              applyStation('ozo-live');
            }}
          >
            Reset
          </PillButton>
        </form>
      )}
      <span className="dim mon-backup-hint" title={target}>
        {target.replace(/^https?:\/\//, '')}
        {stationMeta ? ` · ${stationMeta.note}` : ''}
      </span>
    </div>
  );
}
