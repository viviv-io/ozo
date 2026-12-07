// The texture demo's own bar: start and stop the bed, and its level. maia-ui controls only.
import { useEffect, useState } from 'react';
import { LevelMeter, PillButton } from 'maia-ui';
import type { TextureEngine, TextureLevel } from './engine';

export function TextureBar({ engine }: { engine: TextureEngine }) {
  const [on, setOn] = useState(engine.running);
  const [level, setLevel] = useState<TextureLevel>(engine.level);
  useEffect(() => {
    engine.onLevel = setLevel;
    return () => { engine.onLevel = null; engine.run(false); };
  }, [engine]);
  const toggle = () => { engine.run(!on); setOn(!on); };
  return (
    <div className="syn-pianobar" style={{ marginBottom: 12 }}>
      <PillButton size="md" pressed={on} onClick={toggle} aria-label={on ? 'Stop the texture bed' : 'Start the texture bed'}>
        {on ? 'Stop bed' : 'Start bed'}
      </PillButton>
      <div style={{ width: 260 }}><LevelMeter label="Output" level={level.rms} peak={level.peak} /></div>
      <span className="syn-dim">Keys play pitched resonant noise (Keys level 0 turns it off). Sound only, no visuals: nothing on this page flashes.</span>
    </div>
  );
}
