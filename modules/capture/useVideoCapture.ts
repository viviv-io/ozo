// The React side of video capture for ozo's visual tools (Holo, the broadcast canvas): a VideoRing over the stream
// the page gives, listening only with the global permission and the tool's own switch (both off by default), the
// last N seconds in memory (capped at 200 MB), cleared when switched off, when the tab is hidden (unless the user
// chose to keep listening) or when the stream changes. Capture saves WebM plus a sidecar through the same sinks.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type CaptureSink, VideoRing, captureVideo } from './core';
import { type CapturePrefs, reportListening, toolOn } from './prefs';
import { captureSinks } from './sinks';
import { useAwake, useCaptureKey, useCapturePrefs } from './useCapture';

export interface VideoStreamHandle { stream: MediaStream; release(): void }

export interface VideoCaptureHandle {
  tool: string;
  prefs: CapturePrefs;
  setPrefs: (f: (p: CapturePrefs) => CapturePrefs) => void;
  on: boolean;
  held: number;
  megabytes: number;
  busy: boolean;
  message: { text: string; error: boolean };
  sinks: CaptureSink[];
  capture: (sink?: CaptureSink) => Promise<void>;
}

export function useVideoCapture({ tool, open, source, streamKey = '', staticSite }: {
  tool: string;
  /** Opens the stream to keep (a canvas and its sound); null when there is nothing to record yet. */
  open: () => VideoStreamHandle | null;
  source: { id: string; name: string };
  /** Change it when the thing being recorded changes (a new canvas): the buffer starts again. */
  streamKey?: string;
  staticSite?: boolean;
}): VideoCaptureHandle {
  const [prefs, setPrefs] = useCapturePrefs();
  const awake = useAwake(prefs);
  const on = toolOn(prefs, tool) && awake;
  const [held, setHeld] = useState(0);
  const [megabytes, setMb] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: '', error: false });
  const sinks = useMemo(() => captureSinks({ staticSite }), [staticSite]);
  const ring = useRef<VideoRing | null>(null);
  const openRef = useRef(open); openRef.current = open;

  useEffect(() => {
    if (!on) return;
    const h = openRef.current();
    if (!h) return;
    const r = new VideoRing(h.stream, { seconds: prefs.videoSeconds });
    if (!r.start()) { setMessage({ text: `Video look-back could not start: ${r.error}`, error: true }); h.release(); return; }
    ring.current = r;
    const t = setInterval(() => { setHeld(r.heldSeconds()); setMb(r.bytes / 1048576); reportListening(tool, r.bytes); }, 1000);
    return () => { clearInterval(t); r.stop(); h.release(); if (ring.current === r) ring.current = null; setHeld(0); setMb(0); reportListening(tool, null); };
  }, [on, prefs.videoSeconds, streamKey, tool]);

  const capture = useCallback(async (sink?: CaptureSink) => {
    const r = ring.current;
    if (busy) return;
    if (!r) { setMessage({ text: prefs.allowed ? 'Turn on the video look-back first.' : 'Capture is off on this device. Turn on "Allow capture" first.', error: false }); return; }
    setBusy(true);
    try {
      const res = await captureVideo(r, { source, app: 'ozo', tool });
      if (!res) { setMessage({ text: 'Nothing held yet: give it a second or two.', error: false }); return; }
      const s = await (sink ?? sinks[0]!).save(res);
      const secs = typeof res.info.window === 'number' ? `up to ${res.info.window} s of ` : '';
      setMessage({ text: `Kept ${secs}video${s.id ? ` as ${s.id}` : ''} in ${s.where}.`, error: false });
    } catch (e) { setMessage({ text: `Could not save: ${(e as Error).message}`, error: true }); }
    finally { setBusy(false); }
  }, [busy, source, sinks, tool, prefs.allowed]);

  useCaptureKey(tool, () => on, () => void capture());

  return { tool, prefs, setPrefs, on, held, megabytes, busy, message, sinks, capture };
}
