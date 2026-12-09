// Stream health strip — extracted from Streams.tsx so MonitorPage / CockpitPage do not import the full Streams
// module (circular import + HMR could blank the Streams route after first paint).
import { Readout, ReadoutStrip } from 'maia-ui';
import { audioShare, capInfo, pictureInfo, type Row } from './model';

/** A running stream's health in one strip (bitrate against the cap, audio, fps, encoder, CPU, GPU, picture, look). */
export function StreamHealth({ r, gpu }: { r: Row; gpu: number | null }) {
  const st = r.status, id = r.spec.id;
  if (!st) return null;
  const cap = capInfo(st), pic = pictureInfo(st);
  return (
    <ReadoutStrip label={`${id} health`} className="st-health">
      <Readout label="Bitrate" value={cap.value} note={cap.note} meter={cap.share} meterLabel={`Bitrate: ${cap.text}`} tone={cap.tone} wide />
      <Readout label="Audio" value={st.audioDb === null ? '—' : `${st.audioDb} dB`} note={st.silentFor > 10 ? `silent ${Math.round(st.silentFor)} s` : undefined} meter={audioShare(st.audioDb)} meterLabel={`Audio ${st.audioDb ?? 'no reading'} dB`} tone={st.silentFor > 10 ? 'warn' : 'neutral'} wide />
      <Readout label="Page" value={`${st.pageFps ?? '—'} fps`} />
      <Readout label="Encoder" value={`${st.encFps ?? '—'} fps`} note={`×${st.speed ?? '—'} speed`} />
      <Readout label="CPU" value={`${st.cpu}%`} note={`${st.rssMB} MB`} />
      {gpu !== null && <Readout label="GPU" value={`${gpu}%`} note="whole Mac" />}
      <Readout label="Picture" value={pic.value} note={pic.note || undefined} tone={pic.tone === 'warn' ? 'warn' : 'neutral'} title={pic.text} />
      {st.look && <Readout label="Look" value={st.look} title={st.look} />}
      {(st.restarts ?? 0) > 0 && <Readout label="Restarts" value={st.restarts} tone="warn" />}
    </ReadoutStrip>
  );
}
