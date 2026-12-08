// fetef: the power-user command center, drawn with maia-ui's SearchDeck. Two ways in: the overlay (Mod+Shift+Space,
// the HUD's button, the phone Helpers menu, openFetef()) and the full page (#/command/fetef). One search across
// commands, pages, engines and presets, sounds and captures, kept moments and fm playlists, loves, design passes, docs
// and servers; typed scopes; actions with their own keys; a preview pane; Recent and pins; macros that chain picks.
// Components only (shell.tsx's hot-update rule): the logic is in core.ts, the state in store.ts.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Badge, Kbd, PillButton, SearchDeck, type DeckAction, type DeckItem } from 'maia-ui';
import { emit, get, on, post, toast } from '../../src/api';
import { navigate } from '../../src/router';
import { getPageCommands } from '../../src/ui/Palette';
import { Glyph } from '../../src/ui/glyphs';
import { TierSelect, shows, useTier } from '../../src/ui/tier';
import { bus } from '../audio';
import { shortcuts } from '../shortcuts';
import { sheets } from '../cheatsheets/store';
import { addHudAction } from '../hud/slots';
import { searchIn, type Choice, type CommandInfo } from '../palette/registry';
import { FETEF_KEYS, SCOPES, find, macroEntry, parseQuery, resolveMacro, tailnetLink, PINNED, RECENT, TOP, type Entry, type Kind } from './core';
import { designs, fetef, openNextDesign } from './store';
import type { Design } from './designs';
import { jobEntries, passEntries, stationEntries, stationLinks, type WaitingIssue } from './starfield';
import { runStationAction } from './stationRun';
import { docsFor, localEntries, refreshServer, serverCommandsNow, serverEntries, serversUp } from './sources';
import './fetef.css';

const GLYPH: Record<Kind, string> = {
  command: 'bolt', macro: 'spark', sheet: 'docs', page: 'home', engine: 'instruments', preset: 'wave', sound: 'library', capture: 'tape',
  moment: 'star', playlist: 'song', love: 'star', pass: 'eye', doc: 'docs', server: 'grid', place: 'home', action: 'bolt', job: 'flag',
};
const KIND_LABEL: Record<Kind, string> = {
  command: 'command', macro: 'macro', sheet: 'sheet', page: 'page', engine: 'engine', preset: 'preset', sound: 'sound', capture: 'capture',
  moment: 'moment', playlist: 'playlist', love: 'love', pass: 'pass', doc: 'doc', server: 'server', place: 'place', action: 'action', job: 'job',
};

// fm's own "play a playlist here" (modules/ozo-fm/playlists.ts, from the fm module). Looked up softly, so fetef works
// before and without it: a glob that matches nothing is an empty object.
const FM_PLAYLISTS = import.meta.glob('../ozo-fm/playlists.ts') as Record<string, () => Promise<Record<string, unknown>>>;

let tailnetHost: string | null | undefined;
async function phoneHost(): Promise<string | null> {
  if (tailnetHost === undefined) tailnetHost = await get<{ host: string | null }>('/api/tailnet').then((j) => j.host).catch(() => null);
  return tailnetHost;
}
const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast(`Could not copy: ${text}`, 'warn'); } };
const linkOf = (e: Entry) => (e.route ? `${location.origin}/#${e.route}` : e.url ?? null);
const loopbackUrl = (u: string) => /^http:\/\/(127\.0\.0\.1|localhost):\d+/.test(u);

/** Every action an entry has, the default first (Enter), the next second (Mod+Enter). */
export function actionsFor(e: Entry, pinned: boolean, recording: boolean): DeckAction[] {
  const a: DeckAction[] = [];
  const open = e.route || e.url;
  switch (e.kind) {
    case 'command': case 'sheet': a.push({ id: 'run', label: e.kind === 'sheet' ? 'Open the sheet' : 'Run' }); if (e.route) a.push({ id: 'open', label: 'Open its page' }); break;
    case 'action': a.push({ id: 'run', label: e.verb ?? 'Run' }); break;
    case 'macro': a.push({ id: 'run', label: 'Run every step' }, { id: 'delete', label: 'Delete macro', danger: true }); break;
    case 'sound': case 'capture':
      if (e.audio) a.push({ id: 'play', label: 'Play preview', chord: 'Alt+Enter' });
      if (e.route) a.push({ id: 'open', label: 'Show in Library' });
      if (e.path && e.kind === 'sound') a.push({ id: 'meld', label: 'Send to Smear and meld', chord: 'Alt+s' });
      if (e.path) a.push({ id: 'reveal', label: 'Reveal in Finder', chord: 'Alt+r' });
      break;
    case 'playlist':
      a.push({ id: 'play-here', label: 'Play here' }, { id: 'open-url', label: 'Open in fm' }, { id: 'stream', label: 'Start a stream from this…', chord: 'Alt+t' });
      break;
    case 'moment': case 'pass': case 'doc': a.push({ id: 'open-url', label: e.kind === 'moment' ? 'Open in fm' : e.kind === 'pass' ? 'Open the pass' : 'Read the doc' }); break;
    case 'server': a.push({ id: 'open-url', label: 'Open the server' }, { id: 'open', label: 'Open Health' }); break;
    default: if (open) a.push({ id: e.route ? 'open' : 'open-url', label: 'Open' });
  }
  if (linkOf(e)) a.push({ id: 'copy', label: 'Copy link', chord: 'Alt+c' }, { id: 'copy-phone', label: 'Copy phone link (tailnet)', chord: 'Alt+Shift+c' });
  a.push({ id: 'pin', label: pinned ? 'Unpin' : 'Pin', chord: 'Alt+p' });
  if (e.kind !== 'macro') a.push({ id: 'step', label: recording ? 'Add to the macro' : 'Start a macro with this', chord: 'Alt+m' });
  return a;
}

/** Set by the mounted fetef, so a pick list opens in it. */
let startPick: ((c: CommandInfo) => void) | null = null;

async function runServer(info: CommandInfo, choice?: string): Promise<boolean> {
  const r = await post('/api/palette/run', { id: info.id, ...(choice ? { choice } : {}) });
  if (!r.ok) toast(r.error, 'error'); else { if (r.result?.id) emit({ type: 'job', job: r.result }); toast(`${info.title}${choice ? `: ${choice}` : ''} started`); }
  return true;
}

/** Runs a command entry. Returns whether fetef should close. */
async function runCommand(e: Entry): Promise<boolean> {
  const id = e.id.slice('command:'.length);
  if (id.startsWith('page.')) { getPageCommands().find((c) => c.id === id.slice(5))?.run(); return true; }
  if (id.startsWith('server.')) {
    const cid = id.slice(7);
    const info = (await serverCommandsNow()).find((c: CommandInfo) => c.id === cid);
    if (!info) { toast(`${e.title} is not available`, 'warn'); return false; }
    // A form (a file, several values) opens on its tool's page, as the old palette did.
    if (info.form) { navigate(info.form === 'owner' ? `/runs?owner=${info.id}` : `/runs?form=${encodeURIComponent(info.form)}`); return true; }
    // A pick list opens inside fetef (a crumb; Backspace steps back), then runs with the choice.
    if (info.picks) { startPick?.(info); return false; }
    return runServer(info);
  }
  if (id.startsWith('capture.')) { if (e.route) navigate(e.route); return true; }
  if (!shortcuts.run(id)) toast(`${e.title} can't run here`, 'warn');
  return true;
}

/** Does one action. Returns whether fetef should close (it went somewhere). */
export async function perform(e: Entry, action: string, index: readonly Entry[]): Promise<boolean> {
  switch (action) {
    case 'run':
      if (e.kind === 'action') return runStationAction(e.id.slice('action:'.length), { navigate, open: (u) => { window.open(u, '_blank', 'noopener'); } });
      if (e.kind === 'sheet') { sheets.open(`page:${e.id.slice('sheet:'.length)}`); return true; }
      if (e.kind === 'macro') { await runMacro(e, index); return true; }
      return runCommand(e);
    case 'open': if (e.route) { navigate(e.route); return true; } return false;
    case 'open-url': if (e.url) { window.open(e.url, '_blank', 'noopener'); return true; } return false;
    case 'play': if (e.audio) { await bus.play(e.audio, e.title); toast(`Playing ${e.title}`); } return false;
    case 'meld': if (e.path) { navigate(`/meld?f=${encodeURIComponent(e.path)}`); return true; } return false;
    case 'reveal': if (e.path) { const r = await post('/api/reveal', { path: e.path }).catch(() => ({ error: 'no answer' })); if (r?.error) toast(r.error, 'warn'); } return false;
    case 'play-here': {
      const load = Object.values(FM_PLAYLISTS)[0];
      const mod = load ? await load().catch(() => null) : null;
      const play = mod?.playHere as ((id: string) => Promise<void> | void) | undefined;
      if (play) { await play(e.id.slice('playlist:'.length)); toast(`Playing ${e.title}`); return false; }
      if (e.url) { window.open(e.url, '_blank', 'noopener'); toast('Opened in fm: press Play there'); return true; }
      return false;
    }
    // Only goes to the Streams page with the playlist chosen. Going live stays there: the frame, then the owner types live <hash>.
    case 'stream': navigate(`/command/streams?playlist=${encodeURIComponent(e.id.slice('playlist:'.length))}`); toast('Streams: check the frame, then type live <hash> to go live'); return true;
    case 'copy': { const l = linkOf(e); if (l) await copy(l, 'Link'); return false; }
    case 'copy-phone': {
      const host = await phoneHost();
      const l = e.route ? tailnetLink(host, location.port, e.route) : e.url && host && loopbackUrl(e.url) ? e.url.replace(/^http:\/\/(127\.0\.0\.1|localhost)/, `https://${host}`) : null;
      if (l) await copy(l, 'Phone link'); else toast(host ? 'No phone link for this one' : 'No tailnet name (tailscale not running?)', 'warn');
      return false;
    }
    case 'pin': fetef.togglePin(e.id); return false;
    case 'step': {
      if (!fetef.get().draft) fetef.startDraft();
      const first = actionsFor(e, false, true)[0];
      if (first) { fetef.addStep({ entry: e.id, action: first.id, label: `${first.label}: ${e.title}` }); toast(`Macro: added ${e.title}`); }
      return false;
    }
    case 'delete': fetef.deleteMacro(e.id.slice('macro:'.length)); toast(`Deleted ${e.title}`); return false;
  }
  return false;
}

async function runMacro(e: Entry, index: readonly Entry[]) {
  const m = fetef.get().macros.find((x) => `macro:${x.id}` === e.id);
  if (!m) return;
  const { ok, missing } = resolveMacro(m, index);
  if (missing.length) toast(`Skipping ${missing.length} step(s) no longer found: ${missing.map((s) => s.label).join(', ')}`, 'warn');
  for (const { step, entry } of ok) { await perform(entry, step.action, index); await new Promise((r) => setTimeout(r, 250)); }
}

const designEntry = (d: Design): Entry => ({
  id: `design:${d.pass}`, kind: 'pass', title: d.title, area: 'Designs waiting', url: d.url,
  sub: [d.blocking ? `Blocking: ${d.blocking}` : '', d.project ?? '', d.since ? `since ${d.since.slice(0, 10)}` : ''].filter(Boolean).join(' · '),
  facts: [['Pass', d.pass], ...(d.blocking ? [['Blocking', d.blocking] as [string, string]] : []), ...(d.since ? [['Waiting since', d.since.slice(0, 16).replace('T', ' ')] as [string, string]] : []), ...(d.note ? [['Note', d.note] as [string, string]] : [])],
});

/** The HUD header's "Designs · N" chip: dev server only (public and shared builds never draw it), hidden at 0. */
function DesignsChip() {
  useSyncExternalStore(designs.subscribe, designs.version);
  useEffect(() => {
    void designs.refresh(0);
    const f = () => void designs.refresh();
    addEventListener('focus', f);
    const t = setInterval(() => void designs.refresh(), 180_000);
    return () => { removeEventListener('focus', f); clearInterval(t); };
  }, []);
  const list = designs.list();
  if (!list.length) return null;
  const top = list[0]!;
  return <PillButton size="sm" onClick={() => openNextDesign()} title={`Open the next design to pick: ${top.title}${top.blocking ? ` (blocking: ${top.blocking})` : ''}`}>Designs · {list.length}</PillButton>;
}

function useFetef() { useSyncExternalStore(fetef.subscribe, fetef.version); return fetef.get(); }

/** Fetef's own commands (macros, history), listed with the rest. */
const OWN = (draft: number | null, q: string): Entry[] => [
  ...(draft !== null ? [
    ...(q.trim() ? [{ id: 'fetef:save', kind: 'command' as const, title: `Save macro as “${q.trim()}”`, area: 'Macros', sub: `${draft} step(s)` }] : []),
    { id: 'fetef:discard', kind: 'command' as const, title: 'Discard the macro being recorded', area: 'Macros' },
  ] : [{ id: 'fetef:record', kind: 'command' as const, title: 'Record a macro', area: 'Macros', sub: 'Alt+M on any result adds it as a step; then type a name and pick Save', words: 'chain steps' }]),
  { id: 'fetef:next-design', kind: 'command', title: 'Next design', area: 'Designs', sub: designs.list()[0] ? `Open ${designs.list()[0]!.title}${designs.list()[0]!.blocking ? ' (blocking)' : ''} · ${designs.list().length} waiting` : 'No design waiting for a pick', words: 'design pass pick waiting inbox' },
  { id: 'fetef:forget', kind: 'command', title: 'Forget recent picks', area: 'fetef', words: 'history clear frequent' },
  { id: 'fetef:rebuild', kind: 'command', title: 'Rebuild the search index', area: 'fetef', words: 'refresh reload' },
];

const STATION_SCOPES = new Set(['places', 'actions', 'jobs']);
const STATION_ONLY_OK = new Set(['passes', 'docs', 'servers', 'commands']);

/** `station`: starfield's own index (its places, actions, passes and baton jobs) in place of ozo's pages and tools. */
export function Fetef({ mode, profile = 'ozo' }: { mode: 'overlay' | 'page'; profile?: 'ozo' | 'station' }) {
  const station = profile === 'station';
  const s = useFetef();
  const shown = mode === 'page' || s.open;
  const [serverCmds, setServerCmds] = useState<CommandInfo[]>([]);
  const [, setTick] = useState(0);
  const [docs, setDocs] = useState<Entry[]>([]);
  const [jobs, setJobs] = useState<Entry[]>([]);
  const [up, setUp] = useState<Record<string, boolean>>({});
  const docsQ = useRef('');
  const tier = useTier();
  useSyncExternalStore(designs.subscribe, designs.version);
  useEffect(() => { if (shown) void designs.refresh(); }, [shown]);
  const [picking, setPicking] = useState<{ cmd: CommandInfo; choices: Choice[] | null } | null>(null);
  useEffect(() => {
    if (!shown) { setPicking(null); return; }
    startPick = (cmd) => {
      setPicking({ cmd, choices: null }); fetef.setQ(''); fetef.setScope(null); // the crumb is the only level, so Backspace steps straight back
      void get<Choice[]>(`/api/palette/choices?id=${encodeURIComponent(cmd.id)}`).then((choices) => setPicking((p) => (p?.cmd.id === cmd.id ? { cmd, choices } : p))).catch(() => setPicking((p) => (p ? { ...p, choices: [] } : p)));
    };
    return () => { startPick = null; };
  }, [shown]);

  useEffect(() => {
    if (!shown) return;
    if (station) { void get<{ waiting?: WaitingIssue[] }>('/api/baton').then((b) => setJobs(jobEntries(b.waiting ?? []))).catch(() => setJobs([])); }
    else void serverCommandsNow().then(setServerCmds);
    void refreshServer().then((changed) => changed && setTick((t) => t + 1));
    void serversUp().then(setUp);
  }, [shown]);

  const parsed = parseQuery(s.q, s.scope);
  // A typed prefix ("~", "sound:") becomes the scope chip, and the field keeps only the words.
  useEffect(() => { if (!picking && !s.scope && parsed.scope && s.q.trim()) { fetef.setScope(parsed.scope.id); fetef.setQ(parsed.text); } }, [s.q]); // eslint-disable-line react-hooks/exhaustive-deps
  // Docs are asked as you type (debounced), never copied into the index.
  useEffect(() => {
    const t = parsed.text;
    if (!shown || t.length < 3 || (s.scope && s.scope !== 'docs')) { setDocs([]); return; }
    docsQ.current = t;
    const h = setTimeout(() => { void docsFor(t).then((d) => { if (docsQ.current === t) setDocs(d); }); }, 220);
    return () => clearTimeout(h);
  }, [parsed.text, s.scope, shown]);

  const index = useMemo(() => (station
    ? [...OWN(s.draft ? s.draft.length : null, s.q).filter((e) => !e.id.startsWith('fetef:next-design')), ...stationEntries(stationLinks(location)), ...jobs, ...passEntries(designs.list()), ...serverEntries().filter((e) => e.kind === 'server').map((e) => (e.id in up ? { ...e, up: up[e.id] } : e)), ...docs, ...s.macros.map(macroEntry)]
    : [...OWN(s.draft ? s.draft.length : null, s.q), ...localEntries(s.macros, serverCmds.filter((c) => shows(c.runsOn))), ...serverEntries().map((e) => (e.kind === 'server' && e.id in up ? { ...e, up: up[e.id] } : e)), ...docs,
  ]), [s.macros, s.draft, s.q, serverCmds, docs, up, s.open, tier, jobs, station, designs.version()]); // eslint-disable-line react-hooks/exhaustive-deps
  // Designs waiting lead the empty view (blocking first, then oldest), so a pick never sits forgotten.
  const waiting = __OZO_DEV__ && !station && !s.q.trim() && !s.scope ? designs.list().slice(0, 5).map(designEntry) : [];
  const byId = useMemo(() => new Map([...index, ...waiting].map((e) => [e.id, e])), [index, waiting.map((e) => e.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const found = useMemo(() => find(index, s.q, { scope: s.scope, uses: s.uses, pins: s.pins }), [index, s.q, s.scope, s.uses, s.pins]);
  const pickItems: DeckItem[] | null = picking
    ? searchIn((picking.choices ?? []).map((c) => ({ ...c, area: picking.cmd.title })), s.q).map((c) => ({ id: `choice:${c.id}`, label: c.title, sub: c.subtitle, section: picking.cmd.title, kind: 'choice', icon: <Glyph name="dot" size={13} /> }))
    : null;
  const items: DeckItem[] = pickItems ?? [...waiting.map((entry) => ({ entry, score: 0, section: 'Designs waiting' })), ...found].map((f) => ({
    id: f.entry.id, label: f.entry.title, sub: f.entry.sub, section: f.section, kind: KIND_LABEL[f.entry.kind],
    icon: <Glyph name={f.entry.glyph ?? GLYPH[f.entry.kind]} size={13} />, chord: f.entry.chord, pinned: s.pins.includes(f.entry.id),
    meta: f.entry.kind === 'server' && f.entry.up !== undefined ? <span className={`fetef-dot ${f.entry.up ? 'up' : 'down'}`} aria-label={f.entry.up ? 'running' : 'not running'} /> : undefined,
  }));
  if (!shown) return null;

  const counts = Object.fromEntries(SCOPES.map((sc) => [sc.id, index.filter((e) => sc.kinds.includes(e.kind)).length]));
  const close = () => fetef.close();
  const onRun = async (it: DeckItem, action?: string) => {
    if (picking && it.id.startsWith('choice:')) {
      const cmd = picking.cmd; setPicking(null); fetef.setQ('');
      await runServer(cmd, it.id.slice('choice:'.length));
      if (mode === 'overlay') close();
      return;
    }
    const e = byId.get(it.id);
    if (!e) return;
    if (e.id.startsWith('fetef:')) return own(e.id);
    const act = action ?? actionsFor(e, s.pins.includes(e.id), !!s.draft)[0]?.id;
    if (!act) return;
    fetef.used(e.id);
    const leave = await perform(e, act, index);
    if (leave && mode === 'overlay') close();
  };
  const own = async (id: string) => {
    if (id === 'fetef:record') { fetef.startDraft(); toast('Recording a macro: Alt+M on any result adds a step'); }
    if (id === 'fetef:discard') fetef.dropDraft();
    if (id === 'fetef:save') { const m = fetef.saveDraft(s.q); if (m) { toast(`Saved macro ${m.name}`); fetef.setQ(''); } }
    if (id === 'fetef:next-design') { if (openNextDesign()) { if (mode === 'overlay') close(); } else toast('No design is waiting for a pick'); }
    if (id === 'fetef:forget') { fetef.forget(); toast('Recent picks forgotten'); }
    if (id === 'fetef:rebuild') { await get('/api/fetef/index?fresh=1').catch(() => null); await refreshServer(); setTick((t) => t + 1); toast('Index rebuilt'); }
  };

  return (
    <SearchDeck mode={mode} open={shown} onClose={close} label="fetef: search everything" query={s.q} onQuery={fetef.setQ} items={items}
      scopes={SCOPES.filter((sc) => (STATION_SCOPES.has(sc.id) ? station : !station || STATION_ONLY_OK.has(sc.id))).map((sc) => ({ id: sc.id, label: sc.label, prefix: sc.prefix, count: counts[sc.id] }))} scope={s.scope} onScope={fetef.setScope}
      placeholder={picking ? `Pick one for ${picking.cmd.title}` : s.draft ? 'Find the next step, or type a name and pick Save' : station ? 'Search starfield: a place, an action, a pass, a job…   = places  & actions  ! passes  $ jobs' : 'Search everything:  > commands  / pages  # engines  ~ sounds  * fm  ? docs  @ servers'}
      crumb={picking ? picking.cmd.title : s.draft ? <>● Macro · {s.draft.length} step{s.draft.length === 1 ? '' : 's'}</> : undefined}
      onBack={picking ? () => { setPicking(null); fetef.setQ(''); } : s.draft ? () => fetef.dropDraft() : undefined}
      tools={<><small className="fetef-count">{items.length}</small>{!station && <TierSelect />}</>}
      empty={picking && !picking.choices ? 'Loading the choices…' : s.q ? `Nothing for “${s.q}”. Try a scope (Tab) or fewer words.` : 'Type to search. Pins and recent picks show here.'}
      actions={(it) => { if (it.id.startsWith('choice:')) return [{ id: 'run', label: 'Run with this choice' }]; const e = byId.get(it.id); return e && !e.id.startsWith('fetef:') ? actionsFor(e, s.pins.includes(e.id), !!s.draft) : [{ id: 'run', label: 'Run' }]; }}
      onRun={(it, a) => void onRun(it, a)}
      preview={(it) => (it.id.startsWith('choice:') ? <p className="fetef-note">{picking?.cmd.subtitle ?? picking?.cmd.title}: runs with “{it.label}”.</p> : <Preview e={byId.get(it.id)} section={it.section} />)} />
  );
}

function Preview({ e, section }: { e?: Entry; section?: string }) {
  if (!e) return null;
  return (
    <div className="fetef-preview">
      <div className="fetef-pv-head"><Glyph name={GLYPH[e.kind]} size={18} /><div><strong>{e.title}</strong>{e.sub && <p>{e.sub}</p>}</div></div>
      <div className="fetef-pv-tags">
        <Badge>{KIND_LABEL[e.kind]}</Badge>{e.area && <Badge>{e.area}</Badge>}
        {section === TOP && <Badge tone="ours">Top hit</Badge>}{section === PINNED && <Badge tone="ours">Pinned</Badge>}{section === RECENT && <Badge>Recent</Badge>}
        {e.up !== undefined && <Badge tone={e.up ? 'live' : 'warn'} dot>{e.up ? 'Running' : 'Not running'}</Badge>}
        {e.chord && <Kbd chord={e.chord} />}
      </div>
      {e.facts?.length ? <dl className="fetef-facts">{e.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : null}
      {(e.route || e.url) && <code className="fetef-where">{e.route ? `#${e.route}` : e.url}</code>}
      {e.kind === 'playlist' && <p className="fetef-note">Start a stream opens Streams with this playlist chosen. Going live stays there: check the frame, then type live &lt;hash&gt;.</p>}
    </div>
  );
}

/** Mounted once by the shell's helpers: the overlay and a HUD header button. Its keys (⌘K and ⌘⇧Space) are the
 *  registry's `fetef.open` (modules/shortcuts/ozo.ts). Anything that still asks for "the palette" (the rail's Search
 *  chip, the right-click menu's "Search fetef for …") opens fetef. */
export function FetefMount() {
  useEffect(() => on((e) => { if (e.type === 'palette') fetef.open(e.q ?? ''); }), []);
  useEffect(() => (__OZO_DEV__ ? addHudAction('designs', () => <DesignsChip />) : undefined), []);
  useEffect(() => addHudAction('fetef', () => <PillButton size="sm" onClick={() => fetef.open()} title="fetef: search everything">fetef <Kbd chord={shortcuts.keysOf('fetef.open')[0] ?? FETEF_KEYS[0]} /></PillButton>), []);
  return <Fetef mode="overlay" />;
}
