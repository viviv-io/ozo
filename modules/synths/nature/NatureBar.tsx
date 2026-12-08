// The nature bed's bar on the Instruments page: start and stop the scene, its level, and a link to its own page
// (#/nature: scenes, the pad, the layers). maia-ui controls only.
import { useEffect, useState } from 'react';
import { LevelMeter, PillButton } from 'maia-ui';
import type { NatureEngine, NatureLevel } from './engine';

export function NatureBar({ engine }: { engine: NatureEngine }) {
  const [on, setOn] = useState(engine.running);
  const [level, setLevel] = useState<NatureLevel>(engine.level);
  useEffect(() => {
    engine.onLevel = setLevel;
    return () => { engine.onLevel = null; engine.run(false); };
  }, [engine]);
  const toggle = () => { engine.run(!on); setOn(!on); };
  return (
    <div className="syn-pianobar" style={{ marginBottom: 12 }}>
      <PillButton size="md" pressed={on} onClick={toggle} aria-label={on ? 'Stop the nature bed' : 'Start the nature bed'}>
        {on ? 'Stop bed' : 'Start bed'}
      </PillButton>
      <div style={{ width: 260 }}><LevelMeter label="Output" level={level.rms} peak={level.peak} /></div>
      <a className="syn-dim" href="#/nature">Scenes, the pad and the layers are on its own page</a>
      <span className="syn-dim">Keys fire events: C4 wren, D4 thrush, E4 owl, C5 cricket, D5 frog, E5 log pop, F5 gust, G5 wave, A5 drip, B5 thunder.</span>
    </div>
  );
}
