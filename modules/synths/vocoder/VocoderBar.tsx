// The vocoder demo's own bar: the talker's outside sources (mic, Pool file), freeze, the engine carrier's preset
// and the level. maia-ui controls only. The mic opens only from the Use mic button and is never recorded.
import { useEffect, useState } from 'react';
import { Badge, LevelMeter, PillButton, Select } from 'maia-ui';
import { type PoolSound, VocoderEngine, type VocoderLevel } from './engine';

export function VocoderBar({ engine, values }: { engine: VocoderEngine; values: Record<string, number> }) {
  const [level, setLevel] = useState<VocoderLevel>(engine.level);
  const [, bump] = useState(0);
  const [pool, setPool] = useState<PoolSound[] | null>(null);
  const [pick, setPick] = useState('');
  const [note, setNote] = useState('');
  const [carPreset, setCarPreset] = useState('');

  useEffect(() => {
    engine.onLevel = setLevel;
    engine.onSources = () => bump((n) => n + 1);
    VocoderEngine.poolSounds().then((s) => { setPool(s); setPick(s[0]?.path ?? ''); }, () => setPool([]));
    return () => { engine.onLevel = null; engine.onSources = null; engine.dispose(); };
  }, [engine]);

  const mic = async () => {
    setNote('');
    if (engine.micLive) { engine.micOff(); return; }
    try { await engine.micOn(); } catch (e) { setNote(`Mic not opened: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const file = async () => {
    setNote('');
    if (engine.fileName) { engine.stopFile(); return; }
    const s = pool?.find((x) => x.path === pick);
    if (!s) return;
    try { await engine.playFile(s); } catch (e) { setNote(String(e instanceof Error ? e.message : e)); }
  };
  const frozen = values['voc.freeze'] === 1 || level.frozen;
  const car = engine.carrierEngine;
  const talker = values['mod.source'];

  return (
    <div className="syn-pianobar" style={{ marginBottom: 12 }}>
      <PillButton size="md" pressed={engine.micLive} danger={engine.micLive} onClick={() => void mic()}
        aria-label={engine.micLive ? 'Stop the mic' : 'Use the mic as the talker (live only, nothing recorded)'}>
        {engine.micLive ? 'Stop mic' : 'Use mic'}
      </PillButton>
      {engine.micLive && <Badge tone="live" dot>Mic live, not recorded</Badge>}
      {pool && pool.length > 0 && (
        <>
          <Select label="Pool sound" value={pick} options={pool.map((s) => ({ value: s.path, label: s.name }))} onChange={setPick} />
          <PillButton size="md" pressed={!!engine.fileName} onClick={() => void file()}>{engine.fileName ? 'Stop file' : 'Talk with this file'}</PillButton>
        </>
      )}
      {pool && pool.length === 0 && <span className="syn-dim">No Pool sounds reachable (needs ozo's server).</span>}
      <PillButton size="md" pressed={frozen} onClick={() => engine.freeze(!frozen)} aria-label="Freeze the vowel">{frozen ? 'Frozen' : 'Freeze'}</PillButton>
      {car && (
        <Select label={`${car.name} preset`} value={carPreset || car.presets[0]?.name || ''} options={car.presets.map((p) => ({ value: p.name, label: p.name }))}
          onChange={(n) => { car.loadPreset(n); setCarPreset(n); }} />
      )}
      <div style={{ width: 240 }}><LevelMeter label="Output" level={level.rms} peak={level.peak} /></div>
      <span className="syn-dim">
        {talker === 1 && !engine.micLive ? 'Talker is the mic, but it is off: press Use mic. ' : ''}
        {talker === 2 && !engine.fileName ? 'Talker is a Pool file: pick one and press Talk with this file. ' : ''}
        {note}
      </span>
    </div>
  );
}
