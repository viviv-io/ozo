// The viewers' cheat sheet on the Streams page (#/command/streams): the stations with their glyphs and the word that
// picks each, the looks, the vibes and the commands, exactly as the on-stream card and the bot's chat replies say
// them (modules/broadcast/chat/cheatsheet.ts); the three Twitch About panels ready to copy; buttons that show a list
// on stream now; and what viewers asked for lately. Twitch can't autocomplete bot commands, so these stand in for it.
import { useCallback, useEffect, useState } from 'react';
import { Badge, Collapsible, CopyButton, GlassCard, PillButton } from 'maia-ui';
import { get, steer, toast } from '../../../api';
import type { Sheet } from '../../../../modules/broadcast/chat/cheatsheet';
import { StationGlyph } from '../../../../modules/ozo-fm/StationList';
import { savedGlyphStyle } from '../../../../modules/ozo-fm/glyphs';
import { STATIONS } from '../../../../modules/ozo-fm/stations';
import './viewer-sheet.css';

interface Data { sheet: Sheet; panels: { title: string; text: string }[]; replies: Record<'stations' | 'looks' | 'commands', string>; asks: { t: number; what: string; platform: string | null; done: boolean }[]; everyMin: number }
const hm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const PLATFORM: Record<string, string> = { twitch: 'Twitch', youtube: 'YouTube', sim: 'test chat' };

export default function ViewerSheet() {
  const [d, setD] = useState<Data | null>(null);
  const load = useCallback(async () => { try { setD(await get<Data>('/api/broadcast/chat/cheatsheet')); } catch { /* the station is starting */ } }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 5000); return () => clearInterval(t); }, [load]);
  const show = (kind: 'stations' | 'looks' | 'commands') => void steer('/api/broadcast/chat/show', { kind }).then(() => toast(`Showing ${kind === 'commands' ? 'the cheat sheet' : kind} on stream`)).catch((e) => toast((e as Error).message, 'error'));
  if (!d) return <GlassCard variant="panel" className="vs-card"><h2>Viewer commands</h2><p className="dim">Loading…</p></GlassCard>;
  const style = savedGlyphStyle(), s = d.sheet;
  return (
    <GlassCard variant="panel" className="vs-card">
      <div className="vs-head">
        <div>
          <h2>Viewer commands</h2>
          <p className="dim">What viewers can type. The cheat sheet cycles in on stream every {d.everyMin} min and on !commands; !stations and !looks show their lists.</p>
        </div>
        <div className="vs-acts">
          <PillButton size="sm" onClick={() => show('commands')}>Show cheat sheet</PillButton>
          <PillButton size="sm" onClick={() => show('stations')}>Show stations</PillButton>
          <PillButton size="sm" onClick={() => show('looks')}>Show looks</PillButton>
        </div>
      </div>
      <div className="vs-cols">
        <section>
          <h3>Stations</h3>
          <ul className="vs-stations">
            {s.stations.map((x) => { const i = STATIONS.findIndex((y) => y.id === x.id); return <li key={x.id}><StationGlyph id={x.id} index={i} style={style} size={22} /><span>{x.title}</span><code>!station {x.word}</code></li>; })}
          </ul>
        </section>
        <section>
          <h3>Looks</h3>
          <p>{s.looks.length ? s.looks.join(' · ') : 'None on air.'}</p>
          <h3>Vibes</h3>
          <p>{s.vibes.map((v) => `!vibe ${v}`).join(' · ')}</p>
          <h3>Commands</h3>
          <ul className="vs-cmds">{s.commands.map((c) => <li key={c.usage}><code>{c.usage}</code> {c.does}</li>)}</ul>
        </section>
        <section>
          <h3>Asked lately</h3>
          {d.asks.length ? <ul className="vs-asks">{d.asks.map((a, i) => <li key={i}><span className="mono">{hm(a.t)}</span> {a.what} {a.platform ? <span className="dim">{PLATFORM[a.platform] ?? a.platform}</span> : null} {a.done ? <Badge tone="live">done</Badge> : <Badge tone="neutral">not now</Badge>}</li>)}</ul> : <p className="dim">Nothing yet.</p>}
        </section>
      </div>
      <Collapsible title="Twitch About panels (copy and paste)">
        <p className="dim">Twitch can't autocomplete bot commands, so put these in three About panels under the stream.</p>
        {d.panels.map((pn) => (
          <div key={pn.title} className="vs-panel">
            <div className="vs-panel-head"><b>{pn.title}</b><CopyButton text={pn.text} label={`Copy ${pn.title}`} /></div>
            <pre>{pn.text}</pre>
          </div>
        ))}
        <p className="dim">The bot's chat replies (sent only with a linked Twitch account and "reply": true in station.json):</p>
        {(['stations', 'looks', 'commands'] as const).map((k) => <pre key={k}>{d.replies[k]}</pre>)}
      </Collapsible>
    </GlassCard>
  );
}
