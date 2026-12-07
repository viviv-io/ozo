// Take the capture pop's look-back buffer as decoded audio, for pops that work on a captured buffer (dilid,
// dusud · binaural). The capture tool is another module's; it is read through its public handles, loaded on demand,
// and if they aren't there the answer says so in plain words. Memory only: nothing is saved or sent.

export type Taken = { ok: true; name: string; channels: Float32Array[]; rate: number; seconds: number } | { ok: false; problem: string };

interface Handle { on: boolean; session: { capture(meta: unknown): Promise<{ files: { name: string; type: string; data: Uint8Array | Blob }[] } | null> } }

export async function takeCapture(ctx: BaseAudioContext, tool: string): Promise<Taken> {
  let h: Handle | null | undefined;
  try {
    const mod = (await import('../capture/useCapture')) as unknown as { captureHandles?: { top(): Handle | null } };
    h = mod.captureHandles?.top();
  } catch { h = null; }
  if (!h || !h.on) return { ok: false, problem: 'The capture buffer is off. Open the capture pop, turn its buffer on and play something first.' };
  const res = await h.session.capture({ source: { id: tool, name: tool }, tool });
  const wav = res?.files.find((f) => f.type === 'audio/wav');
  if (!wav) return { ok: false, problem: 'The capture buffer is silent so far.' };
  return decodeAudio(ctx, 'the capture buffer', wav.data);
}

/** Decode audio bytes (a capture, a dropped file) in memory. */
export async function decodeAudio(ctx: BaseAudioContext, name: string, data: Uint8Array | Blob): Promise<Taken> {
  try {
    const bytes = data instanceof Blob ? await data.arrayBuffer() : data.slice().buffer;
    const buf = await ctx.decodeAudioData(bytes);
    const channels = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c));
    return { ok: true, name, channels, rate: buf.sampleRate, seconds: buf.duration };
  } catch (e) {
    return { ok: false, problem: `Could not read ${name}: ${(e as Error).message}` };
  }
}
