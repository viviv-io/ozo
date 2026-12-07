// The status chip: "Live linked · 140 bpm". Shows only while the ozo Link device is heard.
import { liveChipText, useLiveLink } from './client';

export function LiveLinkChip() {
  const s = useLiveLink();
  if (!s.linked) return null;
  return (
    <a className="outline-pill btn-sm rail-chip" href="/api/livelink/demo" target="_blank" rel="noreferrer" title={`ozo Link: ${s.state.track || 'a track'}${s.state.scene ? `, scene ${s.state.scene}` : ''}`}>
      <span className={`dot ${s.state.playing ? 'running' : ''}`} /> {liveChipText(s)}
    </a>
  );
}
