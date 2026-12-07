// folof as a stream overlay (folof-overlay.html): one preset full window on a see-through ground, nothing to click,
// for OBS or any browser source. URL options:
//   ?preset=voxel-overlay   any folof preset (a preset whose shader has a Ground param is drawn see-through)
//   &strength=0.7           audio reaction, 0..1
//   &words=now%20playing%0A{date}%0A{time}   caption words for presets with a caption (title, big line, sub line)
//   &opaque=1               keep the ground (a plain background instead of an overlay)
//   &control=1              follow folof's control channel: lines sent to /api/folof/command steer the look on air
//                           (a preset change melds, never cuts). Off unless asked, so a stream changes only on purpose.
// Sound: ozo's own bus when the page plays it; otherwise the Live link (Ableton's tempo, beat and level) once linked.
// Comfort (Reduce Motion, Performance, Calm) follows the same settings as the app. No WebGL2: the page stays empty.
import { FolofPlayer } from './player';
import { DEFAULT_PRESET, directorFor, presetById, presetGraph } from './presets';
import type { AudioSource } from './feed';
import type { Graph } from './graph';
import { MELD_SECONDS, followControl, runLine } from './remote';
import type { HostAsk } from './director';

export interface OverlayOptions { preset: string; strength: number; words: string | null; opaque: boolean; control: boolean }

export function overlayOptions(search: string): OverlayOptions {
  const q = new URLSearchParams(search);
  const preset = presetById(q.get('preset') ?? '') ? q.get('preset')! : 'voxel-overlay';
  const s = Number(q.get('strength'));
  return { preset, strength: Number.isFinite(s) && q.has('strength') ? Math.min(1, Math.max(0, s)) : presetById(preset)?.strength ?? 0.7, words: q.get('words'), opaque: q.get('opaque') === '1', control: q.get('control') === '1' };
}

/** The preset's graph made ready for an overlay: see-through ground on every node that has one, the words set. */
export function overlayGraph(o: OverlayOptions): Graph {
  const g = presetGraph(o.preset) ?? presetGraph(DEFAULT_PRESET)!;
  for (const n of g.nodes) {
    if ('ground' in n.params) n.params.ground = o.opaque ? 0 : 1;
    if (o.words !== null && n.font === 'caption') n.text = o.words;
  }
  return g;
}

/** Ableton through the Live link as a signal source: its level fills the bands (a little more in the lows). */
function liveSource(read: () => { linked: boolean; playing: boolean; level: number; phase: number }): AudioSource {
  return {
    read(bands, wave) {
      const f = read();
      if (!f.linked || !f.playing) return false;
      const hit = Math.exp(-f.phase * 6);
      for (let i = 0; i < bands.length; i++) bands[i] = Math.min(1, f.level * (1.1 - i / bands.length * 0.6) + (i < 4 ? hit * 0.35 * f.level : 0));
      wave.fill(0);
      return true;
    },
  };
}

export async function mountOverlay(canvas: HTMLCanvasElement, search = location.search): Promise<FolofPlayer | null> {
  const o = overlayOptions(search);
  document.documentElement.style.background = o.opaque ? '#000' : 'transparent';
  document.body.style.background = o.opaque ? '#000' : 'transparent';
  const live = await import('../livelink/client').then((m) => m.liveLink, () => null);
  const clock = () => performance.now() / 1000;
  const transport = live ? () => {
    const f = live.read();
    return f.linked && f.playing && f.tempo > 0 ? { bpm: f.tempo, anchor: clock() - (f.beat * 60) / f.tempo } : null;
  } : undefined;
  let p: FolofPlayer;
  try { p = new FolofPlayer(canvas, { graph: overlayGraph(o), strength: o.strength, transparent: !o.opaque, transport, clock, source: live ? liveSource(() => live.read()) : null, director: directorFor(o.preset) }); } catch { return null; }
  p.start();
  if (o.control) {
    const ask = (a: HostAsk) => {
      if (a.strength !== undefined) p.strength = a.strength;
      if (a.preset && presetById(a.preset)) {
        Object.assign(o, { preset: a.preset });
        p.setGraph(overlayGraph(o), MELD_SECONDS);
        const keep = p.director, next = directorFor(a.preset);
        p.setDirector(next && keep ? keep : next);
        if (p.director) p.director.onAsk = ask;
      }
    };
    if (p.director) p.director.onAsk = ask;
    followControl((line) => runLine(p, line, ask));
  }
  return p;
}
