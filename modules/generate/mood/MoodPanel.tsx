// The Moods and transitions panel on the Generate page (modom): the mood and its macros, nudges, drift, and the four
// section commands as modom curves. Every control is maia-ui's; layout reuses the Voices panel's classes.
import { useEffect, useState } from 'react';
import { Badge, LevelMeter, PillButton, SectionHead, Select } from 'maia-ui';
import { MOODS, NUDGES } from '../../moods';
import type { Generator } from '../generator';
import { stationApi, type StationState } from '../voices/api';
import '../voices/voices.css';

const MACRO_NAMES = ['brightness', 'space', 'grit', 'width', 'density', 'energy'] as const;

export function MoodPanel({ gen }: { gen: Generator | null }) {
  const [st, setSt] = useState<StationState | null>(null);
  const [say, setSay] = useState('');
  useEffect(() => {
    if (!gen) return;
    const api = stationApi(gen);
    const t = setInterval(() => setSt(api.state()), 150);
    return () => clearInterval(t);
  }, [gen]);
  const api = gen ? stationApi(gen) : null;
  const m = st?.mood;
  const playing = st?.playing ?? false;
  const run = (f: () => { say: string }) => setSay(f().say);

  return (
    <section className="gen-card vx" aria-label="Moods and transitions">
      <SectionHead title="Moods and transitions" meta={m ? `${MOODS[m.mood]?.name ?? m.mood} · home ${MOODS[m.home]?.name ?? m.home}` : 'modom'} />
      <p className="vx-dim">modom moves the whole mix (filter, space, grit, width) and Generate's dials on the bar grid. Genre switches pick their own transition.</p>
      <div className="vx-row">
        <Select label="Mood" value={m?.mood ?? 'neutral'} options={Object.values(MOODS).map((x) => ({ value: x.id, label: x.name }))} onChange={(id) => api && run(() => api.mood(id))} disabled={!gen} />
        {NUDGES.map((w) => <PillButton key={w} onClick={() => api && run(() => api.nudge(w))} disabled={!playing}>{w}</PillButton>)}
        <PillButton pressed={m?.drift.on} onClick={() => api && run(() => api.drift(!m?.drift.on, 16))} disabled={!gen}>Drift</PillButton>
      </div>
      <div className="vx-row">
        <PillButton onClick={() => api && run(() => api.build())} disabled={!playing}>Build</PillButton>
        <PillButton onClick={() => api && run(() => api.drop())} disabled={!playing}>Drop</PillButton>
        <PillButton onClick={() => api && run(() => api.breakdown())} disabled={!playing}>Breakdown</PillButton>
        <PillButton onClick={() => api && run(() => api.rewind())} disabled={!playing}>Rewind</PillButton>
        {st && st.section.kind !== 'normal' && <Badge tone="info">{st.section.kind}{st.section.untilBar ? ` to bar ${st.section.untilBar}` : ''}</Badge>}
        {m?.transition && <Badge tone="live">{m.transition.name} {Math.round(m.transition.value * 100)}%</Badge>}
        {!playing && <Badge tone="warn">Press Play first</Badge>}
      </div>
      <div className="vx-parts">
        {MACRO_NAMES.map((k) => (
          <div key={k} className="vx-part">
            <div className="vx-part-head"><b>{k}</b><span className="vx-dim vx-meta">{m ? `${m.macros[k].toFixed(2)} → ${m.target[k].toFixed(2)}` : ''}</span></div>
            <LevelMeter label={`${k} macro`} level={m?.macros[k] ?? 0} showValue={false} />
          </div>
        ))}
        <div className="vx-part">
          <div className="vx-part-head"><b>transition</b><span className="vx-dim">{m?.transition?.name ?? 'none'}</span></div>
          <LevelMeter label="transition knob" level={m?.transition?.value ?? 0} showValue={false} />
        </div>
      </div>
      {say && <p className="vx-say" role="status">{say}</p>}
    </section>
  );
}
