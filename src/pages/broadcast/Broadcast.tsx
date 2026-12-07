// Broadcast (#/broadcast): the station's output, its own mode. Full window, no ozo chrome, nothing to click on the
// picture: the 1920×1080 output canvas (Holo plus the overlays, exactly what is captured), fitted to the window.
// Everything is controlled from the dashboard (#/command/broadcast). Until the sound may start (a click, or the
// station's Chrome, which allows autoplay), a note asks for one click; it is not part of the output. A small "Hear it
// here" switch in the window corner (not in the picture) sends the sound to this machine's speakers.
import { useEffect, useReducer, useRef, useState } from 'react';
import { PillButton, Select, Toggle } from 'maia-ui';
import { createPortal } from 'react-dom';
import { holo } from '../../ui/HoloLayer';
import { arsenal } from '../../ui/arsenal';
import { dropEngine, engine } from './engine';
import './broadcast.css';

export default function Broadcast() {
  const host = useRef<HTMLDivElement>(null);
  const [needsClick, setNeedsClick] = useState(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // the first click or key anywhere resumes the sound (browsers block autoplay until then)
  useEffect(() => {
    const wake = () => void engine().resume().then((ok) => setNeedsClick(!ok));
    window.addEventListener('pointerdown', wake); window.addEventListener('keydown', wake);
    const off = engine().subscribe(redraw);
    return () => { window.removeEventListener('pointerdown', wake); window.removeEventListener('keydown', wake); off(); };
  }, []);
  useEffect(() => {
    const e = engine();
    host.current?.append(e.out);
    document.body.classList.add('bc-on');
    // ozo's own background stops while the station runs (one Holo at a time on the GPU)
    holo()?.setEnabled(false); arsenal()?.setMode('off');
    const prefer = new URLSearchParams(location.hash.split('?')[1] ?? '').get('mime');
    if (prefer === 'mp4' || prefer === 'webm') e.prefer = prefer;
    void e.start().then((ok) => setNeedsClick(!ok));
    return () => {
      document.body.classList.remove('bc-on');
      const mode = (localStorage.getItem('ozo.holo') ?? 'on') as 'on' | 'calm' | 'off';
      holo()?.setEnabled(mode !== 'off'); arsenal()?.setMode(mode);
      // leaving the view ends the station's page (a hot update of this file keeps it)
      if (!location.hash.startsWith('#/broadcast')) dropEngine(); else e.out.remove();
    };
  }, []);
  const click = () => void engine().resume().then((ok) => setNeedsClick(!ok));
  const e = engine(), blocked = needsClick || (e.running && e.suspended);
  return createPortal(<>
    <div className="bc-stage" ref={host} aria-label="Broadcast output" />
    <div className="bc-hear" onPointerDown={(ev) => ev.stopPropagation()}>
      <Toggle label="Hear it here" description="The default output (your speakers); the stream gets the sound either way" checked={e.monitorOn} onChange={(on) => e.setMonitor(on)} />
      <StreamOutControl />
    </div>
    {blocked && <div className="bc-start" onClick={click} role="button" tabIndex={0} onKeyDown={(k) => { if (k.key === 'Enter' || k.key === ' ') click(); }}>
      <div><b>Click to start sound</b>The browser holds the sound back until a click or a key press. Then control it from the dashboard: #/command/broadcast.
        <small>Keep this window visible, on another monitor if you like: browsers slow hidden or minimised windows, and the stream would stutter. The station (bun run station) opens its own window without this limit.</small></div>
    </div>}
  </>, document.body);
}

/** Where the stream mix plays out for the capture (BlackHole 2ch), apart from "Hear it here". Outside the picture. */
function StreamOutControl() {
  const e = engine(), o = e.streamOut;
  if (o.needsPermission) return <div className="bc-out"><PillButton size="sm" onClick={() => void e.findStreamOut(true)}>Allow audio devices</PillButton><small>Once, so the browser shows device names and the stream can play to BlackHole 2ch.</small></div>;
  return <div className="bc-out">
    {o.devices.length > 0 && <Select label="Stream audio to" value={o.device?.id ?? ''} onChange={(id: string) => { const d = o.devices.find((x) => x.id === id); if (d) void e.setStreamOut(d); }}
      options={[...(o.device ? [] : [{ value: '', label: 'Pick an output' }]), ...o.devices.map((d) => ({ value: d.id, label: d.label || 'Unnamed output' }))]} />}
    {!o.blackhole && <small className="bc-warn">BlackHole 2ch isn't here: the capture gets no sound until it is installed or another output is picked.</small>}
    {o.error && <small className="bc-warn">{o.error}</small>}
  </div>;
}
