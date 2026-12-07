// fetef inside starfield: what the Command center app can reach, as search results. Pure (no React, no DOM): the
// places (each Command center page), their main actions, the design passes waiting and baton's jobs.
//
// Safety, in one place:
//  - No result ever holds a secret. The Site PIN entries are verbs ("Site PIN: show"); the PIN is read only when the
//    action runs, by the Site PIN card, as its own Reveal does.
//  - A palette action never does the gated thing. Deploying, approving, rolling back, deleting, DNS and anything that
//    spends money stay on their page behind that page's own confirm: the entry only opens the page (or, for the PIN
//    reset, opens the card's existing confirm dialog). Voice and agents never approve.
import { clean, type Entry } from './core';

/** What an action does when picked. Only these three things exist, so a palette action cannot reach anything else. */
export type Effect =
  | { go: string }                                                     // open a page
  | { go: string; pin: 'show' | 'copy' | 'reset' }                   // the Site PIN card: show, copy, or open its confirm
  | { open: string };                                                // a link (the design-pass inbox, the docs)

export interface StationEntry { id: string; kind: 'place' | 'action'; title: string; sub: string; area: string; words: string; verb?: string; effect: Effect; gated?: string }

const place = (id: string, title: string, sub: string, route: string, words = ''): StationEntry =>
  ({ id: `place:${id}`, kind: 'place', title, sub, area: 'Starfield', words, effect: { go: route } });
const act = (id: string, title: string, sub: string, effect: Effect, words: string, verb: string, gated?: string): StationEntry =>
  ({ id: `action:${id}`, kind: 'action', title, sub, area: 'Starfield', words, verb, effect, ...(gated ? { gated } : {}) });

export const STATION_ENTRIES: readonly StationEntry[] = [
  place('command', 'Command', 'The Command center: what needs you now and every command', '/command', 'home main center needs'),
  place('sites', 'Sites', 'What is live on each site, the deploy pipeline and history', '/command/sites', 'deploys waiting previews approvals pipeline'),
  place('cloudflare', 'Cloudflare', 'Pages, domains, DNS (read only), analytics and R2', '/command/cloudflare', 'pages dns domains analytics r2 health'),
  place('baton', 'baton', "The agents' job queue: waiting on you, the board, machines", '/command/baton', 'jobs agents queue issues waiting'),
  place('streams', 'Streams', 'The virtual streams and the station flow', '/command/streams', 'live stream radio'),
  place('station-source', 'Station source', 'Which ozo checkout the station Mac runs: prepare, switch, switch back, restart', '/command/station-source', 'station nova standby switch restart main checkout'),
  place('folof', 'folof', "Steer folof's shaders: presets, palettes, sudo rave, the shell", '/command/folof', 'shader voxels rave shell palette visuals'),
  place('promo', 'Marketing', 'Promo gallery, captions, post calendar', '/command/promo', 'promo posts calendar captions'),
  place('health', 'Health', 'Every server, login item, repo, disk and Keychain item', '/command/health', 'servers disks keychain status'),
  place('feed', 'Agent Feed', 'Everything agents say in baton, as one running chat', '/command/feed', 'agents chat messages baton'),
  place('dashboard', 'Dashboard', 'The owner\'s cockpit of pops, and Live Now', '/command/dashboard', 'pops cockpit live now'),
  place('browser', 'Browser', 'The docked pages and site previews, and the Preview Bench', '/command/browser', 'previews bench tabs web'),
  place('scripts', 'Scripts', 'Every script and tool: copy it, or run read-only checks', '/command/scripts', 'tools commands terminal'),
  place('records', 'Records', 'Setup records (non-secret facts; secrets only as Keychain names)', '/command/records', 'setup facts keychain names'),
  place('timeline', 'Timeline', 'The feature timeline', '/command/timeline', 'features history'),
  place('broadcast', 'Broadcast', 'The station dashboard', '/command/broadcast', 'station'),
  place('privacy', 'Privacy audits', "Umbra's reports", '/command/privacy', 'umbra audit leaks'),
  place('voicequeue', 'Voice Queue', 'Ideas talked in, triage and the last fingerprint', '/command', 'voice calls fingerprint triage'),
  place('setup', 'Setup', 'Point ozo at your project and folders (opens ozo)', '/setup', 'settings first run folders'),

  // The Site PIN. The card holds the value; these only ask it to show, copy or ask to reset.
  act('pin-show', 'Site PIN: show', 'Reads it from this Mac\'s Keychain and shows it on the card for 30 seconds', { go: '/command/pin', pin: 'show' }, 'site pin passcode password reveal viviv.io ozo.viviv.io', 'Show'),
  act('pin-copy', 'Site PIN: copy', 'Reads it from the Keychain and copies it; it is not listed anywhere', { go: '/command/pin', pin: 'copy' }, 'site pin passcode password clipboard', 'Copy'),
  act('pin-reset', 'Reset site PIN', 'Opens the card with its confirm showing. Nothing changes until you confirm there', { go: '/command/pin', pin: 'reset' }, 'site pin new passcode change rotate log out', 'Open, confirm shows', 'Opens the existing confirm; the reset runs only from that dialog'),

  // Things that look at a page.
  act('cloudflare-health', 'Cloudflare: health', 'Pages projects, domains and the latest deployments', { go: '/command/cloudflare' }, 'pages domains deployments status', 'Open'),
  act('deploys-waiting', 'Deploys waiting', 'Previews and builds waiting for your approval', { go: '/command/sites' }, 'approvals approve previews sites waiting pending', 'Open'),
  act('baton-waiting', 'Jobs waiting on you', "baton's questions for you, first", { go: '/command/baton' }, 'baton agents questions issues owner', 'Open'),
  act('design-queue', 'Design queue', 'Every design pass waiting on a pick', { open: 'PICKS' }, 'designs passes picks inbox review', 'Open the inbox'),
  act('docs', 'Docs', 'The viviv docs and Parcels', { open: 'DOCS' }, 'parcels documentation write-ups', 'Open'),

  // Gated: these open the page only. The change itself stays behind the page's own confirm (ChangeConfirm).
  act('deploy', 'Deploy a site…', 'Opens Sites. A deploy runs only from there, behind its own confirm', { go: '/command/sites' }, 'ship publish release push live', 'Open Sites', 'deploy'),
  act('approve', 'Approve a preview…', 'Opens Sites. Approval is yours, on the page', { go: '/command/sites' }, 'approval accept preview', 'Open Sites', 'approve'),
  act('rollback', 'Roll back a deployment…', 'Opens Cloudflare. The rollback is behind its confirm there', { go: '/command/cloudflare' }, 'revert undo deployment', 'Open Cloudflare', 'rollback'),
  act('domain', 'Attach a domain / change DNS…', 'Opens Cloudflare. Changes are behind its confirm; DNS here is read only', { go: '/command/cloudflare' }, 'dns domain records', 'Open Cloudflare', 'dns'),
  act('delete-preview', 'Delete a preview deployment…', 'Opens Cloudflare. Deleting is behind its confirm', { go: '/command/cloudflare' }, 'remove preview', 'Open Cloudflare', 'delete'),
];

/** The picks inbox and the docs live on this machine's own ports (4377 and 1112), as the app already links them. */
export const stationLinks = (loc: { protocol: string; hostname: string }): { PICKS: string; DOCS: string } => ({
  PICKS: `${loc.protocol}//${loc.hostname}:4377/`,
  DOCS: `${loc.protocol}//${loc.hostname}:1112/`,
});

export function resolveEffect(e: Effect, links: Record<string, string>): Effect {
  return 'open' in e ? { open: links[e.open] ?? e.open } : e;
}

/** The entries fetef shows for starfield's own pages and actions. */
export function stationEntries(links: Record<string, string>): Entry[] {
  return STATION_ENTRIES.map((s) => {
    const eff = resolveEffect(s.effect, links);
    const base: Entry = { id: s.id, kind: s.kind, title: s.title, sub: s.sub, area: s.area, words: s.words, ...(s.verb ? { verb: s.verb } : {}) };
    if ('open' in eff) base.url = eff.open; else base.route = eff.go;
    if (s.gated) base.facts = [['Gated', 'Opens the page only. The change runs from its own confirm.']];
    return base;
  }).map(clean);
}

export interface WaitingIssue { number: number; title: string; question?: string | null; url?: string }
/** baton's issues waiting on the owner, as Jobs. The question is the latest comment's ask (already scrubbed by clean). */
export function jobEntries(waiting: readonly WaitingIssue[]): Entry[] {
  return waiting.slice(0, 40).map((i) => clean({
    id: `job:${i.number}`, kind: 'job', title: `#${i.number} ${i.title}`, area: 'baton', sub: i.question ? `Asks: ${i.question}`.slice(0, 160) : 'Waiting on you',
    route: '/command/baton', words: 'baton waiting owner agent',
  }));
}

export interface DesignLike { pass: string; title: string; url: string; blocking?: string | null; since?: string }
export function passEntries(list: readonly DesignLike[]): Entry[] {
  return list.slice(0, 60).map((d) => clean({
    id: `design:${d.pass}`, kind: 'pass', title: d.title, area: 'Designs waiting', url: d.url,
    sub: [d.blocking ? `Blocking: ${d.blocking}` : '', d.since ? `since ${d.since.slice(0, 10)}` : ''].filter(Boolean).join(' · ') || 'Waiting for a pick',
  }));
}

/** The one thing a palette action may ask of a page. The runner (stationRun.ts) holds no other verbs. */
export const effectOf = (id: string): Effect | null => { const full = id.includes(':') ? id : `action:${id}`; return STATION_ENTRIES.find((s) => s.id === full)?.effect ?? null; };
