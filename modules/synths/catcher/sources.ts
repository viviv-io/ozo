// nemen's page-side sources: the browser's devices, a tab or the system sound, the bus core's taps, and the URL rule.
// Every function that opens a device or a tab must be called from a button press; nothing is opened on load. Streams
// only ever reach the engine's ring (memory); nothing here uploads, saves or sends audio anywhere.
import { routing, routingStarted } from '../../bus/router';
import { externalTaps } from '../../bus/taps';
import type { CatcherEngine } from './engine';

/** Raw capture: no echo cancelling, noise suppression or auto gain, so a sample sounds like the source. */
const RAW: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

/** Audio inputs the browser lists (labels appear once the person has allowed one). */
export async function listInputs(): Promise<{ id: string; label: string }[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Input ${i + 1}` }));
}

/** The mic or a line input (an interface's input is a line in). */
export function openInput(deviceId?: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ audio: { ...RAW, channelCount: 2, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } });
}

/**
 * A browser tab, a window or the whole screen's sound, through getDisplayMedia. Browsers only share audio alongside a
 * picture, so the picture track is stopped at once; only the audio is kept. Throws when nothing audible was shared.
 */
export async function openTab(): Promise<{ stream: MediaStream; kind: 'tab' | 'system'; label: string }> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: { ...RAW },
    // Chrome's hints: offer the system sound and this tab's own sound is not the point.
    ...({ systemAudio: 'include', selfBrowserSurface: 'exclude', preferCurrentTab: false } as Record<string, unknown>),
  } as DisplayMediaStreamOptions);
  for (const t of stream.getVideoTracks()) { t.stop(); stream.removeTrack(t); }
  const audio = stream.getAudioTracks()[0];
  if (!audio) throw new Error('No sound was shared. Pick a tab and tick "Share tab audio" (or "Share system audio").');
  const surface = (audio.getSettings() as { displaySurface?: string }).displaySurface;
  const system = /screen|monitor/.test(surface ?? '') || /system|screen/i.test(audio.label);
  return { stream, kind: system ? 'system' : 'tab', label: system ? 'System sound' : `Tab audio${audio.label ? `: ${audio.label}` : ''}` };
}

/** The bus core's channels and buses (master included) to resample, when the core is running. */
export function busTaps(): { id: string; label: string }[] {
  if (!routingStarted()) return [];
  return routing().listTaps().map((t) => ({ id: t.id, label: t.id === 'master' ? 'Master bus' : t.label || t.id }));
}

/** Listen to a bus tap: in the same context as a node (no extra latency), else through its stream. */
export function listenTap(engine: CatcherEngine, id: string): string {
  const r = routing();
  const label = busTaps().find((t) => t.id === id)?.label ?? id;
  const ctx = engine.start();
  if (ctx === r.ctx) {
    const t = r.tap(id, 'post');
    if (!t) throw new Error(`No bus channel ${id}`);
    return engine.listenNode(t.node, 'bus', label, t.release);
  }
  const ext = externalTaps().find((t) => t.id === id);
  const stream = ext ? ext.stream() : r.tap(id, 'post')?.stream;
  if (!stream) throw new Error(`No bus channel ${id}`);
  // A tap's stream is ozo's own sound: stopping it only ends this copy.
  return engine.listenStream(stream, 'bus', label);
}

/** URLs nemen may fetch: its own origin always; this machine outside the shared studio; anywhere else only in the full flavour. */
export function urlAllowed(url: string, net: boolean, origin = globalThis.location?.origin ?? ''): boolean {
  let u: URL;
  try { u = new URL(url, origin || undefined); } catch { return false; }
  if (u.protocol === 'blob:' || u.protocol === 'data:') return true;
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (u.origin === origin) return true;
  // The shared studio is a public page: only its own files, never the visitor's machine or the internet
  // (and its dist check forbids loopback addresses in the bundle, so the list is left out of that build).
  if (typeof __OZO_SHARED__ !== 'undefined' && __OZO_SHARED__) return false;
  if (['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return true;
  return net;
}
