// Preferences → Look and feel → Holo Foil: tune the foil on the Command Center's cards. One setting for all cards, or pick a card
// and give it its own (Follow All Cards drops that override). The controls and settings model are maia-ui's.
import { useState } from 'react';
import { FoilControls, Select } from 'maia-ui';
import { BOARD_CARDS, foilFor, holo, useHoloPrefs } from '../pages/command/board/holoPref';

export default function HoloFoilCard() {
  const p = useHoloPrefs();
  const [target, setTarget] = useState<string>('all');
  const id = target === 'all' ? null : target;
  const own = id !== null && id in p.cards;
  return (
    <div className="card stack" data-prefs="holo-foil">
      <h3>Holo Foil (Experimental)</h3>
      <p className="dim prefs-note">A rainbow foil on the Command Center's cards that follows the pointer. Saved on this Mac. Reduce Motion and Performance mode keep one still foil and stop the lean.</p>
      <Select label="Card" value={target} onChange={setTarget}
        options={[{ value: 'all', label: 'All Cards' }, ...BOARD_CARDS.map((c) => ({ value: c.id, label: `${c.title}${c.id in p.cards ? ' (own)' : ''}` }))]} />
      <FoilControls value={id === null ? p.all : foilFor(p, id)} onChange={(patch) => holo.set(id, patch)} onReset={() => holo.reset(id)} base={id === null ? undefined : p.all} />
      {id !== null && <p className="dim prefs-note">{own ? 'This card has its own foil. Reset makes it follow All Cards again.' : 'This card follows the shared setting; change anything here to give it its own.'}</p>}
    </div>
  );
}
