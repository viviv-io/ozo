// ozo factory's assembly line (experiment/spark-station): the song on air pulled in section by section, the section
// playing lit, and the next song already on the belt. Display only (no controls), drawn from the shared clock, so it
// shows the same line on every device. The look is the design pass ozo-factory-line's to pick (3 options).
import type { CSSProperties } from 'react';
import type { Position, Schedule } from './stations';

const KIND_COLOUR: Record<string, string> = { Intro: '#7cc7ef', Build: '#f2d14b', Drop: '#ef5a5a', Break: '#f2a2c4', Outro: '#9a9a9a' };
const kindOf = (label: string) => label.split(' ')[0]!;

export function FactoryLine({ sched, pos }: { sched: Schedule; pos: Position }) {
  if (!sched.roll) return null;
  const slots = sched.roll(pos.loop), next = sched.roll(pos.loop + 1);
  const title = sched.title?.(pos.loop) ?? '', nextTitle = sched.title?.(pos.loop + 1) ?? '';
  const left = Math.max(0, sched.loop - pos.inLoop);
  return (
    <div className="fm-factory" aria-label={`On the line: ${title}, ${pos.slot.label.split(' · ')[0]}. Next off the line: ${nextTitle}.`}>
      <p className="fm-factory-title"><b>{title}</b> <span className="fm-now">song {pos.loop + 1} · next: {nextTitle} in {Math.floor(left / 60)}:{String(Math.floor(left % 60)).padStart(2, '0')}</span></p>
      <ol className="fm-belt" aria-hidden="true">
        {slots.map((s) => {
          const k = kindOf(s.label), state = s.i < pos.slot.i ? 'done' : s.i === pos.slot.i ? 'now' : 'coming';
          return (
            <li key={s.i} className={`fm-belt-sec ${state}`} style={{ flexGrow: s.dur, '--sec': KIND_COLOUR[k] ?? '#888', '--fill': state === 'now' ? `${(100 * pos.inStop) / s.dur}%` : state === 'done' ? '100%' : '0%' } as CSSProperties}>
              <span>{s.label.split(' · ')[0]}</span>
            </li>
          );
        })}
        <li className="fm-belt-next" style={{ flexGrow: sched.loop * 0.18 }}><span>next · {next.length} sections</span></li>
      </ol>
    </div>
  );
}
