// ozo's hookup to maia-ui's Experimental switch: registers what's new behind it (experimental.json, the list
// other surfaces read too) so the switch shows its gentle "new" cue, and tells the server when a piece is opened so the
// repo list's `seen` follows. Off by default: with it off every page stays as it was.
import { registerExperimental, subscribeExperimental } from 'maia-ui';
import LIST from '../../experimental.json';

registerExperimental(LIST.items);

const told = new Set<string>(LIST.items.filter((i) => i.seen).map((i) => i.id));
subscribeExperimental((s) => {
  for (const id of s.seen) {
    if (told.has(id) || !LIST.items.some((i) => i.id === id)) continue;
    told.add(id);
    void fetch('/api/experimental/seen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => undefined);
  }
});
