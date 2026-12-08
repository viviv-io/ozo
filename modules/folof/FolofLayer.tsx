// A folof preset as a live layer anywhere in ozo (Holo's Background tab, a stream card, the fm stage, a Playground
// node's preview). Renders nothing unless Experimental is on. Reacts to what ozo plays (the bus master tap) once the
// shared AudioContext runs; follows the motion bus. Comfort rules come with FolofPlayer.
import { useEffect, useRef } from 'react';
import { useExperimental } from 'maia-ui';
import { busSource } from './feed';
import { followMotionBus } from './events';
import { FolofPlayer } from './player';
import { DEFAULT_PRESET, directorFor, presetById, presetGraph } from './presets';

export interface FolofLayerProps {
  preset?: string;
  strength?: number;
  className?: string;
  label?: string;
  /** Ozomatic and other mix pages that must show folof even when Experimental is off. */
  always?: boolean;
}

export function FolofLayer({ preset = DEFAULT_PRESET, strength, className, label = 'folof look', always = false }: FolofLayerProps) {
  const { on } = useExperimental();
  const armed = always || on;
  const ref = useRef<HTMLCanvasElement>(null);
  const player = useRef<FolofPlayer | null>(null);
  useEffect(() => {
    if (!armed || !ref.current) return;
    let gone = false, offMotion: (() => void) | null = null;
    try {
      const p = new FolofPlayer(ref.current, { graph: presetGraph(preset) ?? presetGraph(DEFAULT_PRESET)!, strength: strength ?? presetById(preset)?.strength ?? 0.6, director: directorFor(preset) });
      player.current = p; p.start();
      void busSource().then(async (src) => {
        if (gone) { src?.dispose?.(); return; }
        p.setSource(src);
        const { routing } = await import('../bus'); const ctx = routing().ctx; p.setClock(() => ctx.currentTime);
      });
      void followMotionBus().then((off) => { if (gone) off(); else offMotion = off; });
    } catch { /* no WebGL2: nothing drawn */ }
    return () => { gone = true; offMotion?.(); player.current?.dispose(); player.current = null; };
  }, [armed, preset]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (player.current && strength !== undefined) player.current.strength = strength; }, [strength]);
  if (!armed) return null;
  return <canvas ref={ref} className={className} aria-label={label} data-feed="folof-layer" />;
}
