// #/command/folof: a dashboard for steering folof's shaders while streaming. Preset cards, quick buttons (palette,
// shape, finish, sudo rave / exit, the shell), a command line in folof's shell language, and a live log of every line
// sent on the channel (from here, a chat session, or the shell itself). It only talks to folof's control channel
// (model.ts); a line changes only pictures that follow it (the stream overlay only with &control=1). No sound here.
// Until the running ozo server has the folof route (ozo #15; it needs a restart on that build) the page says so and sends nothing.
// The ozo server is a setting on the page (default 127.0.0.1:47137, loopback only, saved per machine); `?server=` in
// the address overrides it for one visit. Drift (folof #17) has its own panel: on/off, the looks and their weights,
// the timing sliders, follow the music, and the voxel density. Sliders send once they settle, never per pixel.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, CommandLine, EmptyState, GlassCard, OutputLog, PillButton, Select, Slider, Stepper, TextField, TileGrid, Toggle, type Option } from 'maia-ui';
import { DEFAULT_DRIFT } from '../../../../modules/folof/drift';
import { toast } from '../../../api';
import { useRoute } from '../../../router';
import { Page } from '../../../ui/bits';
import { cleanServer, DEFAULT_SERVER, DENSITY, densityLine, DRIFT_SLIDERS, driftFollow, driftNumber, driftOn, driftSet, driftWeight, formatLine, lastPreset, mergeLog, parseEvent, presetCards, probe, QUICK, sendLine, SERVER_KEY, serverBase, withWeight, type ControlLine, type DriftLook, type DriftNumber, type PresetCard, type Reach } from './model';
import AutopilotCard from '../autopilot/AutopilotCard';
import './folof.css';

const REACH_BADGE: Record<Reach, { tone: 'live' | 'warn' | 'error' | 'neutral'; text: string }> = {
  checking: { tone: 'neutral', text: 'checking…' },
  live: { tone: 'live', text: 'channel live' },
  missing: { tone: 'warn', text: 'no folof server' },
  down: { tone: 'error', text: 'ozo not answering' },
};

export default function Folof() {
  const { qs } = useRoute();
  const [saved, setSaved] = useState<string | null>(() => { try { return localStorage.getItem(SERVER_KEY); } catch { return null; } });
  const base = serverBase(qs.toString(), saved);
  const overridden = !!cleanServer(qs.get('server') ?? '');
  const [draft, setDraft] = useState(base);
  useEffect(() => setDraft(base), [base]);
  const applyServer = (raw: string) => {
    const c = cleanServer(raw);
    if (c === null) { toast('Only a server on this Mac: http://127.0.0.1:<port> or http://localhost:<port>.', 'error'); return; }
    try { localStorage.setItem(SERVER_KEY, c); } catch { /* private mode */ }
    setSaved(c); setLog([]); setListening(null); setReach('checking');
  };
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
    <Page title="folof" line={<>Steer folof's shaders on the control channel{<> · server <code>{base || 'this page'}</code></>}. A line changes every picture that follows the channel; the stream overlay follows only with <code>&amp;control=1</code>.</>}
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

      <AutopilotCard base={base} />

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

      <DriftPanel cards={cards} live={live} send={send} />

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

      <GlassCard variant="panel" className="ff-panel">
        <h2>Server</h2>
        <p className="ff-dim">The ozo that carries folof's control channel. Leave it empty to use this page's own server.{overridden ? ' The address bar (server=) overrides this for now.' : ''}</p>
        <div className="ff-server">
          <TextField label="ozo server" value={draft} placeholder={DEFAULT_SERVER} onChange={setDraft} />
          <PillButton onClick={() => applyServer(draft)} disabled={cleanServer(draft) === base}>Use</PillButton>
          <PillButton onClick={() => applyServer(DEFAULT_SERVER)} disabled={base === DEFAULT_SERVER}>Default</PillButton>
        </div>
      </GlassCard>
    </Page>
  );
}

/** Drift: the looks evolve on their own. The page can't read a player's drift, so it shows what it last sent (starting
 *  from folof's defaults); every change is one shell line. */
function DriftPanel({ cards, live, send }: { cards: PresetCard[]; live: boolean; send: (line: string) => Promise<void> }) {
  const [on, setOn] = useState(DEFAULT_DRIFT.on);
  const [follow, setFollow] = useState(DEFAULT_DRIFT.follow);
  const [looks, setLooks] = useState<DriftLook[]>(DEFAULT_DRIFT.looks);
  const [nums, setNums] = useState<Record<DriftNumber, number>>({ hold: DEFAULT_DRIFT.hold, vary: DEFAULT_DRIFT.vary, meld: DEFAULT_DRIFT.meld, wander: DEFAULT_DRIFT.wander, min: DEFAULT_DRIFT.min });
  const [density, setDensity] = useState(0.35);
  const [adding, setAdding] = useState('');
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  useEffect(() => () => { for (const t of Object.values(timers.current)) clearTimeout(t); }, []);
  /** Send once a slider has been still for 400 ms. */
  const settle = (key: string, line: string) => { clearTimeout(timers.current[key]); timers.current[key] = setTimeout(() => void send(line), 400); };
  const name = (id: string) => cards.find((c) => c.id === id)?.name ?? id;
  const addOpts: Option<string>[] = [{ value: '', label: 'Add a look…' }, ...cards.filter((c) => !looks.some((l) => l.id === c.id)).map((c) => ({ value: c.id, label: c.name }))];
  const weigh = (id: string, w: number) => { const line = driftWeight(id, w); if (!line) return; setLooks((l) => withWeight(l, id, w)); settle(`w:${id}`, line); };
  const all = driftSet(looks);
  return (
    <GlassCard variant="panel" className="ff-panel ff-drift" data-off={live ? undefined : ''}>
      <h2>Drift</h2>
      <p className="ff-dim">The looks change on their own: each holds a while, then melds into another, picked by weight. These controls show what this page last sent.</p>
      <div className="ff-drift-grid">
        <div className="ff-drift-col">
          <Toggle label="Drift" description={on ? 'drift on' : 'drift off'} checked={on} onChange={(v) => { if (!live) return; setOn(v); void send(driftOn(v)); }} />
          <Toggle label="Follow the music" description="Move on early when the music changes section" checked={follow} onChange={(v) => { if (!live) return; setFollow(v); void send(driftFollow(v)); }} />
          {DRIFT_SLIDERS.map((d) => (
            <Slider key={d.key} label={d.label} min={d.min} max={d.max} step={d.step} value={nums[d.key]} disabled={!live}
              display={`${nums[d.key]}${d.unit ? ` ${d.unit}` : ''}`}
              onChange={(v) => { setNums((n) => ({ ...n, [d.key]: v })); settle(d.key, driftNumber(d.key, v)); }} />
          ))}
          <Slider label="Density" min={DENSITY.min} max={DENSITY.max} step={DENSITY.step} value={density} disabled={!live} display={density.toFixed(2)}
            onChange={(v) => { setDensity(v); settle('density', densityLine(v)); }} />
        </div>
        <div className="ff-drift-col">
          <span className="ff-row-title">Looks and weights</span>
          {looks.length ? looks.map((l) => (
            <div key={l.id} className="ff-look">
              <span className="ff-look-name" title={l.id}>{name(l.id)}</span>
              <Stepper label={`Weight of ${name(l.id)}`} hideLabel value={l.weight} min={0} max={10} step={1} disabled={!live} onChange={(w) => weigh(l.id, w)} />
              <PillButton size="sm" disabled={!live} onClick={() => weigh(l.id, 0)} title={`drift drop ${l.id}`}>Drop</PillButton>
            </div>
          )) : <p className="ff-dim">No looks in the set.</p>}
          <Select label="Add a look" value={adding} options={addOpts} disabled={!live} onChange={(id) => { setAdding(''); if (id) weigh(id, 1); }} />
          <PillButton disabled={!live || !all} title={all ?? 'No looks with weight'} onClick={() => { if (all) { setOn(true); void send(all); } }}>Send the whole set</PillButton>
        </div>
      </div>
    </GlassCard>
  );
}
