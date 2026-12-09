// Engines that already play to the speakers (tumut, and any master that was not hosted) move onto the routing
// core when an effect sits on the mixer, so the insert hears them. A master in another AudioContext is bridged
// with a media stream. Ones hosted inside another engine stay where they are.
import { speakerMasters, whenSpeakerMaster, type Master } from '../synths/engine/master';
import { busRouted, setBusRouted } from './flag';
import { routing } from './router';

const moved = new WeakSet<Master>();
const ids = new WeakMap<Master, string>();
let seq = 0;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'instrument';
const idFor = (m: Master) => {
  let id = ids.get(m);
  if (!id) { id = `eng:${slug(m.label)}-${++seq}`; ids.set(m, id); }
  return id;
};

function move(m: Master): boolean {
  if (moved.has(m) || !m.goesToSpeakers()) return false;
  const r = routing();
  const input = r.channel(idFor(m), { name: m.label, source: 'engine' }).input;
  if (m.context === r.ctx) m.retarget(input);
  else {
    const cap = m.context.createMediaStreamDestination();
    m.retarget(cap);
    r.ctx.createMediaStreamSource(cap.stream).connect(input);
  }
  moved.add(m);
  void (r.ctx as AudioContext).resume?.();
  return true;
}

whenSpeakerMaster((m) => { if (busRouted()) move(m); });

/** Turn routing on and move every engine still playing to the speakers onto its own channel. */
export function pullSpeakersOntoBus(): number {
  setBusRouted(true);
  let n = 0;
  for (const m of speakerMasters()) if (move(m)) n++;
  return n;
}
