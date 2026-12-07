// The on-screen piano: white and black keys from the shared layout, played with mouse or touch (drag across keys
// to glide). Marks keys held, in the scale, the tonic, and the tones of the chord in focus.
import { useRef } from 'react';
import { keyboardLayout, layoutWidth, pitchName } from 'theory';

export interface PianoProps {
  low: number;
  high: number;
  held: ReadonlySet<number>;
  scale: ReadonlySet<number>;
  tonic: number | null;
  focus: ReadonlySet<number>;
  onDown: (note: number) => void;
  onUp: (note: number) => void;
}

export function Piano({ low, high, held, scale, tonic, focus, onDown, onUp }: PianoProps) {
  const keys = keyboardLayout(low, high);
  const width = layoutWidth(keys);
  const pointerNote = useRef(new Map<number, number>());
  const noteAt = (e: React.PointerEvent): number | null => {
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const n = el?.closest<HTMLElement>('[data-note]')?.dataset.note;
    return n === undefined ? null : Number(n);
  };
  const press = (e: React.PointerEvent) => {
    const n = noteAt(e);
    if (n === null) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointerNote.current.set(e.pointerId, n);
    onDown(n);
  };
  const move = (e: React.PointerEvent) => {
    const was = pointerNote.current.get(e.pointerId);
    if (was === undefined) return;
    const n = noteAt(e);
    if (n === null || n === was) return;
    onUp(was);
    pointerNote.current.set(e.pointerId, n);
    onDown(n);
  };
  const release = (e: React.PointerEvent) => {
    const was = pointerNote.current.get(e.pointerId);
    if (was === undefined) return;
    pointerNote.current.delete(e.pointerId);
    onUp(was);
  };
  const cls = (pitch: number, kind: string) => {
    const pc = ((pitch % 12) + 12) % 12;
    return ['kp-key', kind, held.has(pitch) && 'held', scale.has(pc) && 'in-scale', tonic === pc && 'tonic', focus.has(pc) && 'focus'].filter(Boolean).join(' ');
  };
  return (
    <div className="kp play-surface" role="group" aria-label="Piano keyboard" onContextMenu={(e) => e.preventDefault()} onPointerDown={press} onPointerMove={move} onPointerUp={release} onPointerCancel={release}>
      {keys.map((k) => (
        <div
          key={k.pitch}
          data-note={k.pitch}
          className={cls(k.pitch, k.kind)}
          style={{ left: `${(k.x / width) * 100}%`, width: `${(k.width / width) * 100}%` }}
          title={pitchName(k.pitch)}
          aria-label={pitchName(k.pitch)}
          aria-pressed={held.has(k.pitch)}
        >
          {k.kind === 'white' && k.pc === 0 && <span className="kp-c">{pitchName(k.pitch)}</span>}
        </div>
      ))}
    </div>
  );
}
