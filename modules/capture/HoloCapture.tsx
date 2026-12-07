// Video look-back for Holo: the background canvas behind ozo (whichever runtime draws it) plus the shared audio bus,
// kept in memory while switched on; Capture saves the last N seconds as WebM. Mounted by Holo's Player.
import { bus } from '../audio';
import { canvasStream } from './core';
import { useVideoCapture } from './useVideoCapture';
import { VideoCaptureBar } from './VideoCaptureBar';

export function HoloCapture({ look }: { look?: string }) {
  const cap = useVideoCapture({
    tool: 'holo',
    source: { id: 'holo', name: look ? `Holo ${look}` : 'Holo' },
    open: () => {
      const cv = document.querySelector<HTMLCanvasElement>('canvas.holo-canvas:not(.off)');
      return cv ? canvasStream(cv, bus.analyserNode, 30) : null;
    },
  });
  return <VideoCaptureBar cap={cap} what="Holo" />;
}
