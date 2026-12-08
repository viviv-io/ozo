// Approve And Go Live: one button per waiting build. Pressing it opens ChangeConfirm (maia-ui) with the site, commit, dist
// hash prefix, size change and smoke result; only its second press (the confirm button) sends the press to the server,
// which runs exactly `deploy approve <site> <commit> --dist <hash12>` for that row (modules/sites/approve.ts).
// A superseded build or one whose smoke test did not pass shows why and cannot be pressed. Never voice, never a link.
import { useEffect, useState } from 'react';
import { Badge, ChangeConfirm, LinkButton, PrimaryButton } from 'maia-ui';
import { approveBuild, loadStatus, refusal, stateTone, TITLES, waitingText, type Awaiting } from './api';

/** "216 KB gz (+1 KB)" from the pipeline's summary line ("ozo-site 4d6b7f6 · 216 KB gz (+1 KB) · built in 16 s"). */
export const sizeChange = (summary: string) => summary.split(' · ').slice(1).find((p) => /\bKB|MB\b/.test(p)) ?? 'not measured';
export const hostOf = (address: string | null, id: string) => address?.replace(/^https:\/\//, '') ?? TITLES[id] ?? id;

export default function Approve({ site, host, address, a, onDone }: { site: string; host: string; address: string | null; a: Awaiting; onDone?: () => void }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ dry: boolean; message: string } | null>(null);
  const [wait, setWait] = useState<string | null>(null);
  const why = refusal(a);
  // The deploy tool waits its turn for the pipeline (up to 5 min); while it does, say what the pipeline is doing.
  useEffect(() => {
    if (!busy) { setWait(null); return; }
    let live = true;
    const look = () => loadStatus().then((s) => { if (live) setWait(waitingText(s.running)); }).catch(() => {});
    const t = setInterval(look, 3000); look();
    return () => { live = false; clearInterval(t); };
  }, [busy]);
  const press = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await approveBuild(site, a);
      if (r.ok) { setDone({ dry: r.dryRun, message: r.message }); setOpen(false); onDone?.(); } else { setErr(r.message || 'The deploy tool refused.'); onDone?.(); }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); onDone?.(); }   // the rows may have changed: show them again
    setBusy(false);
  };
  return (
    <span className="si-row si-approve">
      <LinkButton href={a.url} variant="pill" size="sm" external>Preview</LinkButton>
      {done ? (
        <span className="si-row" role="status">
          <Badge tone={done.dry ? 'info' : 'live'} dot>{done.dry ? 'Dry run only: nothing went live' : 'Live'}</Badge>
          {!done.dry && address ? <a className="mono" href={address} target="_blank" rel="noreferrer">{host}</a> : null}
        </span>
      ) : (
        <PrimaryButton size="sm" disabled={!!why} title={why ?? undefined} onClick={() => { setErr(null); setOpen(true); }}>Approve and Go Live</PrimaryButton>
      )}
      {why ? <span className="faint si-small">{why}</span> : null}
      <ChangeConfirm
        open={open} title={`Say yes before ${host} goes live`}
        summary="Only this press says yes, to exactly this build. It is never given by voice or from a link."
        changes={[
          { label: 'Site', to: `${site} → ${host}` },
          { label: 'Commit', to: <span className="mono">{a.commit}</span> },
          { label: 'Dist', to: <span className="mono">{a.dist}</span> },
          { label: 'Size change', to: sizeChange(a.summary) },
          { label: 'Smoke result', to: <Badge tone={stateTone(a.smoke)} dot>{a.smoke || 'not run'}</Badge> },
        ]}
        confirmLabel={`Yes, go live on ${host}`} busy={busy} busyLabel={wait ?? 'Going live…'} error={err}
        onConfirm={press} onCancel={() => setOpen(false)}
      />
    </span>
  );
}
