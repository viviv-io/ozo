// folof as a stream overlay (folof-overlay.html): one preset full window on a see-through ground, nothing to click,
// for OBS or any browser source. URL options:
//   ?preset=voxel-overlay   any folof preset (a preset whose shader has a Ground param is drawn see-through)
//   &strength=0.7           audio reaction, 0..1
//   &words=now%20playing%0A{date}%0A{time}   caption words for presets with a caption (title, big line, sub line)
//   &opaque=1               keep the ground (a plain background instead of an overlay)
//   &control=1              follow folof's control channel: lines sent to /api/folof/command steer the look on air
//                           (a preset change melds, never cuts). Off unless asked, so a stream changes only on purpose.
//   &drift=voxel-shell:3,prism-drift:1   the looks evolve on their own through these presets (weights after the colon)
//   &hold=90&vary=0.35&meld=4&wander=0.5&follow=1&min=30   the drift's timing (see drift.ts); the shell's drift lines
//                           change it live when &control=1 is on too
// Sound: ozo's own bus when the page plays it; otherwise the Live link (Ableton's tempo, beat and level) once linked.
// Comfort (Reduce Motion, Performance, Calm) follows the same settings as the app. No WebGL2: the page stays empty.
import { FolofPlayer } from './player';
import { DEFAULT_PRESET, directorFor, presetById, presetGraph } from './presets';
import type { AudioSource } from './feed';
import type { Graph } from './graph';
import { MELD_SECONDS, followControl, runLine } from './remote';
import { DEFAULT_DRIFT, Drift, runDrift, type DriftPatch } from './drift';
import { onFolofEvent } from './events';
import { comfortState } from 'maia-ui';
import type { HostAsk } from './director';

export interface OverlayOptions { preset: string; strength: number; words: string | null; opaque: boolean; control: boolean; drift: DriftPatch | null }

/** The drift from the URL: `drift=a:3,b:1` plus the timing options; null without `drift`. */
function driftFrom(q: URLSearchParams): DriftPatch | null {
  const list = q.get('drift');
  if (!list) return null;
  const weights: Record<string, number> = {};
  for (const part of list.split(',')) {
    const [id = '', w] = part.split(':');
    if (presetById(id)) weights[id] = Number.isFinite(Number(w)) && w ? Number(w) : 1;
  }
  const n = (k: string) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : undefined);
  return { on: true, replace: true, weights, hold: n('hold'), vary: n('vary'), meld: n('meld'), wander: n('wander'), min: n('min'), follow: q.has('follow') ? q.get('follow') === '1' : undefined };
}

export function overlayOptions(search: string): OverlayOptions {
  const q = new URLSearchParams(search);
  const preset = presetById(q.get('preset') ?? '') ? q.get('preset')! : 'voxel-overlay';
  const s = Number(q.get('strength'));
  return { preset, strength: Number.isFinite(s) && q.has('strength') ? Math.min(1, Math.max(0, s)) : presetById(preset)?.strength ?? 0.7, words: q.get('words'), opaque: q.get('opaque') === '1', control: q.get('control') === '1', drift: driftFrom(q) };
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
  const drift = new Drift(DEFAULT_DRIFT);
  if (o.drift) drift.update(o.drift);
  const switchTo = (id: string, meld: number) => {
    Object.assign(o, { preset: id });
    p.setGraph(overlayGraph(o), meld);
    const keep = p.director, next = directorFor(id);
    p.setDirector(next && keep ? keep : next);
    if (p.director) p.director.onAsk = ask;
  };
  const ask = (a: HostAsk) => {
    if (a.strength !== undefined) p.strength = a.strength;
    if (a.preset && presetById(a.preset)) switchTo(a.preset, MELD_SECONDS);
    if (a.drift) drift.update(a.drift);
  };
  if (p.director) p.director.onAsk = ask;
  if (o.control) followControl((line) => runLine(p, line, ask));
  runDrift({
    drift,
    current: () => o.preset,
    go: switchTo,
    field: () => {
      const f = p.runner.getGraph()?.nodes.find((n) => n.kind === 'voxel');
      const base = presetGraph(o.preset)?.nodes.find((n) => n.kind === 'voxel')?.params;
      return f && base ? { id: f.id, base } : null;
    },
    morph: (snap, sec) => p.runner.morphTo(snap, sec, p.time),
    reduce: () => comfortState().reduceMotion,
    now: () => performance.now() / 1000,
  }, (onSection) => onFolofEvent((e) => { if (e.type === 'section') onSection(); }));
  return p;
}
