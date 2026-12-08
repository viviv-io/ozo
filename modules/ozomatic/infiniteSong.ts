// One-click endless Generate song for Ozomatic: real library music that keeps playing and drives looks.
import { bus } from '../audio';
import type { Generator } from '../generate/generator';
import type { GenIndex } from '../generate/genindex';
import { generatorFor, session } from '../generate/session';
import { setHoloSignal } from '../../src/ui/holoSignal';

let indexPromise: Promise<GenIndex> | null = null;
let busy = false;

export function loadGenerateIndex(): Promise<GenIndex> {
  if (session().index) return Promise.resolve(session().index!);
  indexPromise ??= fetch('/api/generate/index').then(async (r) => {
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `index ${r.status}`);
    return r.json() as Promise<GenIndex>;
  });
  return indexPromise;
}

export function songPlaying(): boolean {
  return Boolean(session().gen?.flow.isPlaying);
}

export function songBusy(): boolean {
  return busy;
}

/** Start (or stop) the endless Generate song. Must run from a click. */
export async function toggleInfiniteSong(): Promise<{ playing: boolean; note: string }> {
  if (busy) return { playing: songPlaying(), note: 'Starting…' };
  busy = true;
  try {
    if (songPlaying()) {
      session().gen?.stop();
      setHoloSignal(null);
      return { playing: false, note: '' };
    }
    const index = await loadGenerateIndex();
    const gen: Generator = generatorFor(index);
    bus.pause();
    setHoloSignal(() => gen.signal());
    await gen.play();
    const s = gen.state();
    return {
      playing: true,
      note: `Infinite song · ${s.key} · ${s.tempo} BPM · ${s.mood} · keeps generating from your library`,
    };
  } finally {
    busy = false;
  }
}

/** Clear the Holo override when leaving Ozomatic so the shell falls back to the shared bus. */
export function releaseInfiniteSongDrive(): void {
  if (!songPlaying()) setHoloSignal(null);
}
