// Capture for the Mixer and the routing core: a look-back buffer on any channel or bus (master by default), post-
// fader. With "Route sources through the bus" off, only sources already on the bus are heard here.
import { useEffect, useState } from 'react';
import { Select } from 'maia-ui';
import { routing } from '../bus';
import { CaptureMount } from './Mount';

export function BusCapture() {
  const [ids, setIds] = useState<string[]>(['master']);
  const [id, setId] = useState('master');
  useEffect(() => {
    const read = () => { try { const n = routing().graph.nodes.map((x) => x.id); setIds((cur) => (cur.join() === n.join() ? cur : n.length ? n : ['master'])); } catch { /* no router yet */ } };
    read();
    const t = setInterval(read, 2000);
    return () => clearInterval(t);
  }, []);
  const [tap, setTap] = useState<AudioNode | null>(null);
  useEffect(() => {
    let t: { node: AudioNode; release(): void } | null = null;
    try { const x = routing().tap(id, 'post'); t = x; setTap(x?.node ?? null); } catch { setTap(null); }
    return () => { t?.release(); };
  }, [id]);
  return (
    <div>
      <Select label="Capture from" layout="stack" value={id} options={ids.map((x) => ({ value: x, label: x }))} onChange={setId} />
      <CaptureMount key={id} tool="mixer" name={`Mixer ${id}`} nodes={() => tap} describe={() => ({ source: { id, name: `Mixer ${id}` } })} />
    </div>
  );
}
