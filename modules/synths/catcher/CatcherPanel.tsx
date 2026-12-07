// nemen's own panel: grab (input, tab or system sound, an ozo sound, a file, a video or a URL), the look-back ring, and
// the capture (its region, tags, root, the dice, earlier captures). Every control is maia-ui's. While a device or a
// tab is open, maia-ui's LiveInputBadge shows it, red, with a Stop for each; leaving the panel closes them all.
import '../../../src/sharedFlag';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge, BufferWave, CaptureButton, Chip, ChipRow, Dropzone, ExperimentalBadge, IconButton, LiveInputBadge, NumberField,
  PaneGroup, PillButton, Segmented, Select, ShuffleIcon, TextField, TrimView, type TrimMarks,
} from 'maia-ui';
import { FEED_ENGINES } from '../granular/engine';
import { noteName } from '../sampler/dsp';
import { type CatcherEngine, RING_SECONDS } from './engine';
import { busTaps, listInputs, listenTap, openInput, openTab, urlAllowed } from './sources';
import './catcher.css';

type Grab = 'input' | 'tab' | 'ozo' | 'file';
const NET = typeof __OZO_NET__ !== 'undefined' && __OZO_NET__;

/** The ring's live wave, polled about 10 times a second while something is listened to. */
function useRingPeaks(engine: CatcherEngine, on: boolean) {
  const peaks = useRef<{ lo: Float32Array; hi: Float32Array; count: number } | null>(null);
  const [cols, setCols] = useState(RING_SECONDS * 50);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const t = setInterval(() => {
      if (document.hidden) return;
      void engine.peaks().then((p) => { if (live && p) { peaks.current = p; setCols(p.cols); } });
    }, 100);
    return () => { live = false; clearInterval(t); };
  }, [engine, on]);
  return { peaks: () => peaks.current, cols };
}

export function CatcherPanel({ engine, values, onParams }: { engine: CatcherEngine; values: Record<string, number>; onParams?: () => void }) {
  const [grab, setGrab] = useState<Grab>('input');
  const [inputs, setInputs] = useState<{ id: string; label: string }[]>([]);
  const [device, setDevice] = useState('');
  const [ozo, setOzo] = useState('feed:0');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [, bump] = useState(0);
  const live = engine.liveInputs();
  const listening = live.length > 0;
  const ring = useRingPeaks(engine, listening);

  useEffect(() => {
    engine.onChange = () => bump((n) => n + 1);
    engine.onError = (m) => setError(m);
    // Privacy: leaving the panel closes every device and tab and empties the ring. Captures stay in memory.
    return () => { engine.onChange = null; engine.onError = null; engine.dispose(); };
  }, [engine]);
  useEffect(() => { if (grab === 'input') void listInputs().then(setInputs).catch(() => setInputs([])); }, [grab, listening]);

  const run = async (what: string, f: () => Promise<unknown>) => {
    setBusy(what); setError('');
    try { await f(); onParams?.(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(''); }
  };

  const ozoOptions = useMemo(() => [
    ...busTaps().map((t) => ({ value: `bus:${t.id}`, label: `${t.label} (resample)` })),
    ...FEED_ENGINES.map((e, i) => ({ value: `feed:${i}`, label: `${e.label} (played here)` })),
  ], [grab]);

  const cap = engine.current;
  // Read from the engine, not `values`: the dice and the marks change these from here, and the page may not re-read.
  const rs = engine.getParam('region.start'), re = engine.getParam('region.end');
  const marks: TrimMarks = { start: rs, loop: rs, end: re, fade: 0 };
  const setMarks = (m: TrimMarks) => { engine.setParam('region.start', m.start); engine.setParam('region.end', m.end); bump((n) => n + 1); onParams?.(); };
  const catchSecs = values['catch.seconds'] ?? engine.getParam('catch.seconds');

  return (
    <div className="nemen">
      <div className="nemen-bar">
        <LiveInputBadge inputs={live} onStop={(id) => engine.unlisten(id)} idle="Nothing is listening. Captures stay in this page's memory; nothing is uploaded." />
        <ExperimentalBadge id="nemen" />
      </div>

      <PaneGroup title="Grab">
        <div className="nemen-bar">
          <Segmented label="Grab from" value={grab} onChange={setGrab} options={[
            { value: 'input', label: 'Mic or line' }, { value: 'tab', label: 'Tab or system' },
            { value: 'ozo', label: 'ozo sound' }, { value: 'file', label: 'File, video or URL' },
          ]} />
          <span className="syn-dim" role="status">{busy || error}</span>
        </div>
        {grab === 'input' && (
          <div className="nemen-bar">
            <Select label="Input" value={device} onChange={setDevice} options={[{ value: '', label: 'Default input' }, ...inputs.map((i) => ({ value: i.id, label: i.label }))]} />
            <PillButton size="md" onClick={() => void run('Opening the input…', async () => {
              const stream = await openInput(device || undefined);
              const name = inputs.find((i) => i.id === device)?.label ?? 'Microphone';
              engine.listenStream(stream, /line|interface|usb|in \d/i.test(name) ? 'line' : 'mic', name);
            })}>Listen</PillButton>
            <span className="syn-dim">Asks the browser first. The last {RING_SECONDS} s stay in memory only.</span>
          </div>
        )}
        {grab === 'tab' && (
          <div className="nemen-bar">
            <PillButton size="md" onClick={() => void run('Waiting for the share picker…', async () => {
              const t = await openTab();
              engine.listenStream(t.stream, t.kind, t.label);
            })}>Share a tab or the system sound</PillButton>
            <span className="syn-dim">Pick a tab and tick its audio. Only the sound is kept; the picture is dropped at once.</span>
          </div>
        )}
        {grab === 'ozo' && (
          <div className="nemen-bar">
            <Select label="ozo sound" value={ozo} onChange={setOzo} options={ozoOptions} />
            <PillButton size="md" onClick={() => void run('Listening…', async () => {
              if (ozo.startsWith('bus:')) listenTap(engine, ozo.slice(4));
              else await engine.startFeed(Number(ozo.slice(5)));
            })}>Listen</PillButton>
            <span className="syn-dim">{ozoOptions.some((o) => o.value.startsWith('bus:')) ? 'Bus channels and the master resample what plays there.' : 'Turn on Route sources through the bus (Mixer) to resample any channel or the master.'}</span>
          </div>
        )}
        {grab === 'file' && (
          <div className="nemen-grid">
            <Dropzone label="Drop a sound or a video" hint="Audio files, or a video's soundtrack. Read here, never uploaded." accept="audio/*,video/*"
              onFiles={(f) => void run(`Reading ${f[0]!.name}…`, () => engine.loadFile(f[0]!))} />
            <div className="nemen-bar">
              <TextField label="URL" value={url} onChange={setUrl} placeholder={NET ? 'https://… (a sound you have the rights to)' : 'This machine only in this flavour'} />
              <PillButton size="md" disabled={!url || !urlAllowed(url, NET)} onClick={() => void run('Fetching…', () => engine.loadUrl(url))}>Fetch</PillButton>
            </div>
          </div>
        )}
      </PaneGroup>

      <PaneGroup title="Look-back">
        <BufferWave peaks={ring.peaks} capacity={ring.cols} on={listening} label="The last seconds heard" offText="nothing is listening" level={() => engine.level.peak} />
        <div className="nemen-bar">
          <CaptureButton label={`Catch last ${catchSecs} s`} held={engine.level.filled} window={catchSecs} verb="holding" offText="nothing is listening"
            disabled={!listening} busy={!!busy} onCapture={() => void run('Catching…', () => engine.catchLast())} />
          <PillButton size="md" pressed={engine.recording} danger={engine.recording} disabled={!listening && !engine.recording}
            onClick={() => void run(engine.recording ? 'Cutting the take…' : '', () => (engine.recording ? engine.recordStop() : engine.recordStart()))}>
            {engine.recording ? 'Stop and keep' : 'Record'}
          </PillButton>
          <PillButton size="sm" disabled={!listening} onClick={() => engine.clearRing()}>Forget the ring</PillButton>
        </div>
      </PaneGroup>

      <PaneGroup title="Capture">
        {cap ? (
          <>
            <TrimView channels={cap.channels} label={`${cap.label}: region`} marks={marks} onMarks={setMarks} seconds={cap.measure.seconds} height={110} />
            <div className="nemen-bar">
              <ChipRow>{cap.measure.tags.map((t) => <Chip key={t} label={t} />)}</ChipRow>
              <IconButton aria-label="Roll a random region" onClick={() => { engine.dice(); onParams?.(); }}><ShuffleIcon /></IconButton>
            </div>
            <div className="nemen-bar">
              <span className="syn-dim">
                {cap.measure.seconds.toFixed(2)} s · peak {cap.measure.peakDb.toFixed(1)} dBFS · loudness {cap.measure.loudDb.toFixed(1)} dBFS
                {cap.measure.pitch ? ` · ${cap.measure.pitch.name} (${cap.measure.pitch.hz.toFixed(1)} Hz)` : ' · no clear pitch'} · {cap.measure.hits} hits
              </span>
              <NumberField label={`Root ${noteName(cap.root)}`} value={cap.root} min={0} max={127} onChange={(n) => engine.setRoot(n)} />
            </div>
            {engine.captures.length > 1 && (
              <Select label="Earlier captures" value={cap.id} onChange={(id) => engine.use(id)}
                options={engine.captures.map((c) => ({ value: c.id, label: `${c.label} (${c.measure.seconds.toFixed(1)} s)` }))} />
            )}
          </>
        ) : (
          <p className="syn-dim">Nothing caught yet. Listen to something and press Catch, or drop a file. Then play the keys.</p>
        )}
        {cap && cap.source === 'ring' && !listening && <Badge tone="neutral">From the look-back, now closed</Badge>}
      </PaneGroup>
    </div>
  );
}
