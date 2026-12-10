// Emergency backup listen: open a configurable URL (default https://fm.ozo.viviv.io) when local Hear fails.
import { useState } from 'react';
import { PillButton, TextField } from 'maia-ui';
import {
  DEFAULT_BACKUP_LISTEN_URL,
  openBackupListen,
  readBackupListenUrl,
  writeBackupListenUrl,
} from './backupListen';

/** Compact open + optional URL editor for monitor headers / dock. */
export function BackupListenControls({ compact = false }: { compact?: boolean }) {
  const [url, setUrl] = useState(readBackupListenUrl);
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState(url);

  const save = () => {
    const next = writeBackupListenUrl(draft);
    setUrl(next);
    setDraft(next);
    setEdit(false);
  };

  if (compact) {
    return (
      <button
        type="button"
        className="mon-dock-pop"
        onClick={() => openBackupListen(url)}
        title={`Backup listen — ${url}`}
      >
        Backup ↗
      </button>
    );
  }

  return (
    <div className="mon-backup" aria-label="Backup listen">
      <PillButton onClick={() => openBackupListen(url)} title={`Open ${url}`}>
        Backup listen
      </PillButton>
      <PillButton onClick={() => { setDraft(url); setEdit((e) => !e); }} title="Change backup URL">
        {edit ? 'Hide URL' : 'Set URL'}
      </PillButton>
      {edit && (
        <form
          className="mon-backup-form"
          onSubmit={(e) => { e.preventDefault(); save(); }}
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
              setUrl(next);
              setDraft(next);
            }}
          >
            Reset
          </PillButton>
        </form>
      )}
      <span className="dim mon-backup-hint" title={url}>
        {url.replace(/^https?:\/\//, '')}
      </span>
    </div>
  );
}
