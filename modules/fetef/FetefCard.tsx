// The Command center's card for fetef: what it is, its key, and the way in.
import { GlassCard, Kbd, LinkButton } from 'maia-ui';
import { FETEF_KEYS } from './core';

export default function FetefCard() {
  return (
    <GlassCard variant="panel" className="command-card">
      <h2>fetef</h2>
      <p>The power-user search: commands, pages, engines and presets, sounds and captures, fm moments and playlists, loves, design passes, docs and servers, with actions, pins, recent picks and macros. <Kbd chord={FETEF_KEYS[0]} /> anywhere.</p>
      <LinkButton href="#/command/fetef" variant="pill" size="sm">Open full page</LinkButton>
    </GlassCard>
  );
}
