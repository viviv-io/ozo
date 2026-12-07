// #/command/folof: a dashboard for steering folof's shaders while streaming. Preset cards, quick buttons (palette,
// shape, finish, sudo rave / exit, the shell), a command line in folof's shell language, and a live log of every line
// sent on the channel (from here, a chat session, or the shell itself). It only talks to folof's control channel
// (model.ts); a line changes only pictures that follow it (the stream overlay only with &control=1). No sound here.
// Until the running ozo server has the folof route (ozo #15; it needs a restart on that build) the page says so and sends nothing.
// `?server=http://127.0.0.1:<port>` points it at another ozo on this Mac (loopback only), such as a spare one.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, CommandLine, EmptyState, GlassCard, OutputLog, PillButton, TileGrid } from 'maia-ui';
import { toast } from '../../../api';
import { useRoute } from '../../../router';
import { Page } from '../../../ui/bits';
import { formatLine, lastPreset, mergeLog, parseEvent, presetCards, probe, QUICK, sendLine, serverBase, type ControlLine, type PresetCard, type Reach } from './model';
import './folof.css';

const REACH_BADGE: Record<Reach, { tone: 'live' | 'warn' | 'error' | 'neutral'; text: string }> = {
  checking: { tone: 'neutral', text: 'checking…' },
  live: { tone: 'live', text: 'channel live' },
  missing: { tone: 'warn', text: 'no folof server' },
  down: { tone: 'error', text: 'ozo not answering' },
};

export default function Folof() {
  const { qs } = useRoute();
  const base = serverBase(qs.toString());
  const cards = useMemo(() => presetCards(), []);
  const [reach, setReach] = useState<Reach>('checking');
  const [log, setLog] = useState<ControlLine[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [listening, setListening] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const live = reach === 'live';

  // Look for the route; while it isn't there, look again every 10 s (it appears once ozo restarts on a build with #15).
  const check = useCallback(async () => {
    const r = await probe(base);
    setReach(r.reach);
    if (r.reach === 'live') setLog((l) => mergeLog(l, r.lines));
    return r.reach;
  }, [base]);
  useEffect(() => {
    let stop = false; let t: ReturnType<typeof setTimeout> | null = null;
    const loop = async () => { const r = await check(); if (!stop && r !== 'live') t = setTimeout(loop, 10_000); };
    void loop();
    return () => { stop = true; if (t) clearTimeout(t); };
  }, [check]);

  // Follow the channel once it's live. EventSource reconnects on its own; a closed stream sends us back to checking.
  const es = useRef<EventSource | null>(null);
  useEffect(() => {
    if (!live || typeof EventSource === 'undefined') return;
    const s = new EventSource(`${base}/api/folof/stream`);
    es.current = s;
    s.onmessage = (e) => { const l = parseEvent(e.data); if (l) setLog((x) => mergeLog(x, [l])); };
    s.onerror = () => { if (s.readyState === EventSource.CLOSED) { setReach('checking'); void check(); } };
    return () => { s.close(); es.current = null; };
  }, [live, base, check]);

  const send = async (line: string) => {
    if (!live || busy) return;
    setBusy(true);
    const r = await sendLine(base, line);
    setBusy(false);
    setHistory((h) => [...h.filter((x) => x !== line), line].slice(-50));
    if (!r.ok) { toast(r.error ?? 'Not sent.', 'error'); if (/route|404|reach|fetch/i.test(r.error ?? '')) void check(); return; }
    if (r.sent) setLog((x) => mergeLog(x, [r.sent!]));
    if (r.listening !== undefined) setListening(r.listening);
  };

  const picked = lastPreset(log);
  const b = REACH_BADGE[reach];
  return (
    <Page title="folof" line={<>Steer folof's shaders on the control channel{base ? <> · server <code>{base}</code></> : null}. A line changes every picture that follows the channel; the stream overlay follows only with <code>&amp;control=1</code>.</>}
      actions={<><Badge tone={b.tone} dot>{b.text}</Badge>{listening !== null && live && <Badge tone="neutral">{listening} following</Badge>}<PillButton onClick={() => void check()}>Check again</PillButton></>}>
      {reach === 'missing' && (
        <GlassCard variant="panel" className="ff-banner">
          <p><b>No folof server.</b> ozo answers, but it has no <code>/api/folof</code> route yet. The control channel came with ozo #15 (Chrome voxels); it shows up once ozo restarts on a build that has it. This page checks again every 10 seconds and sends nothing until then.</p>
        </GlassCard>
      )}
      {reach === 'down' && (
        <GlassCard variant="panel" className="ff-banner">
          <p><b>ozo isn't answering</b>{base ? <> at <code>{base}</code></> : null}. Start it with <code>bun run dev</code> (or check <code>?server=</code>). This page checks again every 10 seconds.</p>
        </GlassCard>
      )}

      <div className="ff-grid">
        <GlassCard variant="panel" className="ff-panel ff-shell">
          <h2>Shell</h2>
          <CommandLine label="folof shell line" prompt="starfield@folof:~$" placeholder={live ? 'palette rose · morph --shape hex · sudo rave 12 · help' : 'waiting for the folof server…'} history={history} onRun={(l) => void send(l)} disabled={!live || busy} />
          <OutputLog label="Channel log" lines={log.map(formatLine)} status={live ? 'running' : 'idle'} statusText={live ? 'following' : reach === 'checking' ? 'checking' : 'not connected'} maxHeight={320}
            empty={live ? 'No lines yet. Send one, or wait for the shell.' : 'The log fills once the channel is live.'}
            actions={<PillButton size="sm" onClick={() => setLog([])} disabled={!log.length}>Clear</PillButton>} />
        </GlassCard>

        <GlassCard variant="panel" className="ff-panel ff-quick">
          <h2>Quick</h2>
          {QUICK.map((g) => (
            <div key={g.id} className="ff-row" role="group" aria-label={g.title}>
              <span className="ff-row-title">{g.title}</span>
              <div className="ff-row-buttons">
                {g.items.map((q) => <PillButton key={q.line} size="sm" danger={q.danger} disabled={!live || busy} title={q.line} onClick={() => void send(q.line)}>{q.label}</PillButton>)}
              </div>
            </div>
          ))}
        </GlassCard>
      </div>

      <GlassCard variant="panel" className="ff-panel">
        <h2>Presets</h2>
        <p className="ff-dim">Each card sends <code>preset &lt;id&gt;</code>; the picture melds into the new look over 2.5 s.</p>
        {cards.length ? (
          <TileGrid<PresetCard> label="folof presets" items={cards} itemKey={(c) => c.id} itemLabel={(c) => `${c.name}: ${c.line}`} value={picked} minWidth={220}
            onPick={(id) => { if (live) void send(`preset ${id}`); else toast('No folof server yet: nothing sent.', 'warn'); }}
            render={(c) => (
              <div className="ff-card" data-off={live ? undefined : ''}>
                <div className="ff-card-head"><b>{c.name}</b>{c.shell && <Badge tone="ours">shell</Badge>}{c.loved && <Badge tone="neutral">loved</Badge>}{c.experimental && <Badge tone="warn">experimental</Badge>}</div>
                <code className="ff-id">{c.id}</code>
                <span className="ff-line">{c.line}</span>
              </div>
            )} />
        ) : <EmptyState title="No presets">folof's preset list is empty.</EmptyState>}
      </GlassCard>
    </Page>
  );
}
