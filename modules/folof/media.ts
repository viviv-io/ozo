// Picture sources for media nodes. Everything stays on this device: files are read locally, the camera and screen are
// only opened from a click and never sent anywhere (no network code here at all).

export interface MediaHandle { el: TexImageSource; live: boolean; stop(): void; label: string }

/** An image file (drop or pick). */
export async function imageFromFile(file: File): Promise<MediaHandle> {
  const url = URL.createObjectURL(file);
  const img = new Image(); img.src = url;
  await img.decode();
  return { el: img, live: false, label: file.name, stop: () => URL.revokeObjectURL(url) };
}

/** A video file, looped and muted (its sound is not used; the music drives the picture). */
export async function videoFromFile(file: File): Promise<MediaHandle> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.src = url; v.muted = true; v.loop = true; v.playsInline = true;
  await v.play().catch(() => undefined);
  return { el: v, live: true, label: file.name, stop: () => { v.pause(); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); } };
}

function streamVideo(stream: MediaStream, label: string, onEnded: () => void): MediaHandle {
  const v = document.createElement('video');
  v.srcObject = stream; v.muted = true; v.playsInline = true;
  void v.play().catch(() => undefined);
  for (const t of stream.getTracks()) t.addEventListener('ended', onEnded);
  return { el: v, live: true, label, stop: () => { for (const t of stream.getTracks()) t.stop(); v.srcObject = null; } };
}

/** The webcam. Call only from a click (the browser asks first). Video only, never audio. */
export async function startCamera(onEnded: () => void): Promise<MediaHandle> {
  const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  return streamVideo(s, 'Camera', onEnded);
}

/** A screen, window or tab, through the browser's own picker, where the browser allows it. */
export async function startScreen(onEnded: () => void): Promise<MediaHandle> {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('This browser can\'t share a screen.');
  const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  return streamVideo(s, 'Screen', onEnded);
}

/** Canvases on the page that can be a feed (Holo, scopes, another folof graph), with a name for each. */
export function pageCanvases(exclude?: HTMLCanvasElement | null): { label: string; el: HTMLCanvasElement }[] {
  return [...document.querySelectorAll('canvas')].filter((c) => c !== exclude && c.width > 16 && c.height > 16)
    .map((c, i) => ({ label: c.getAttribute('aria-label') || c.dataset.feed || c.className.split(' ')[0] || `Canvas ${i + 1}`, el: c }));
}
