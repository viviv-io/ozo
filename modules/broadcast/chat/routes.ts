// Chat routes, under the station's own (dev server or --station, loopback only). POSTs must be JSON from a loopback
// page, like the rest of /api/broadcast. Nothing here returns viewer text or names.
import { body, fail, json, type Ctx } from '../../../server/http';
import { loopback } from '../../mode';
import { ChatController, SIM_EMOJI, type ControllerDeps } from './controller';
import type { PollKind } from './poll';
import { cleanName } from './owner';
import { aboutPanels, reply, sheet } from './cheatsheet';

export const makeController = (deps: ControllerDeps) => new ChatController(deps);

export async function chatRoutes({ req, p, m, url }: Ctx, c: ChatController): Promise<Response | null> {
  if (!p.startsWith('/api/broadcast/chat')) return null;
  if (!loopback(url.hostname)) return fail('loopback only', 403);
  if (m !== 'GET') {
    const o = req.headers.get('origin');
    if (!(req.headers.get('content-type') ?? '').includes('application/json')) return fail('send JSON', 415);
    if (o) { try { if (!loopback(new URL(o).hostname)) return fail('loopback pages only', 403); } catch { return fail('bad origin', 403); } }
  }
  if (p === '/api/broadcast/chat' && m === 'GET') return json(c.status());
  if (p === '/api/broadcast/chat/effects' && m === 'GET') return json(c.effects());
  // the viewers' cheat sheet (Streams page): the sheet, the Twitch About panels, the chat replies, what viewers asked
  if (p === '/api/broadcast/chat/cheatsheet' && m === 'GET') {
    const sh = sheet(c.looks());
    return json({ sheet: sh, panels: aboutPanels(sh), replies: { stations: reply('stations', sh), looks: reply('looks', sh), commands: reply('commands', sh) }, asks: c.status().asks, everyMin: c.settings.sheetEveryMin });
  }
  if (p === '/api/broadcast/chat/show' && m === 'POST') {
    const k = String((await body(req)).kind);
    if (k !== 'stations' && k !== 'looks' && k !== 'commands') return fail('kind: stations, looks or commands');
    c.showList(k); return json({ ok: true });
  }
  if (p === '/api/broadcast/chat/settings' && m === 'POST') { c.setSettings((await body(req)) as never); return json(c.status()); }
  if (p === '/api/broadcast/chat/sim' && m === 'POST') {
    const b = await body(req);
    if (typeof b.text === 'string') c.sim.push(b.text.slice(0, 200), { user: typeof b.user === 'string' ? b.user : undefined, role: b.role === 'owner' || b.role === 'moderator' ? b.role : 'viewer', kind: b.kind === 'superchat' || b.kind === 'member' || b.kind === 'subscriber' ? b.kind : 'text', name: typeof b.name === 'string' ? cleanName(b.name) || undefined : undefined });
    if (typeof b.emoji === 'string' && (SIM_EMOJI as readonly string[]).includes(b.emoji)) c.sim.push(b.emoji, { user: `e${Math.floor(Math.random() * 1e7)}` });
    if (b.crowd && typeof b.crowd === 'object') c.sim.setCrowd(b.crowd as never);
    return json(c.status());
  }
  // the dashboard's Card field: the owner on this machine (loopback only, like every dashboard route) shows a card
  if (p === '/api/broadcast/chat/card' && m === 'POST') {
    const b = await body(req);
    if (typeof b.text !== 'string') return fail('text', 400);
    c.sim.push(`!card ${b.text.slice(0, 240)}`, { role: 'owner', user: 'dashboard' });
    return json({ last: c.status().owner[0] ?? null });
  }
  if (p === '/api/broadcast/chat/poll' && m === 'POST') {
    const k = String((await body(req)).kind) as PollKind;
    if (!['song', 'look', 'vibe', 'theme', 'station'].includes(k)) return fail('kind: song, look, vibe, theme or station');
    const v = c.startPoll(k);
    return v ? json(v) : fail(k === 'theme' && c.themePollIn() > 0 ? `the theme poll cools down for ${Math.ceil(c.themePollIn() / 60)} more min` : c.locked ? 'chat is locked (!unlock)' : 'a poll is already running, or there are fewer than two choices', 409);
  }
  if (p === '/api/broadcast/chat/help' && m === 'POST') { c.setHelp(Boolean((await body(req)).open)); return json(c.status()); }
  if (p === '/api/broadcast/chat/queue' && m === 'POST') return json({ taken: c.takeQueue() });
  return fail('no such endpoint', 404);
}
