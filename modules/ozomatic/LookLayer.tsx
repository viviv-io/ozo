// One Holo look drawn into Ozomatic's stage via holo-arsenal Stage + ozo's audio feed.
import { useEffect, useRef } from 'react';
import { Stage } from 'holo-arsenal';
import { loseContext, OzoFeed } from '../../src/ui/arsenal';

export interface LookLayerProps {
  lookId: string;
  opacity?: number;
  reduceMotion?: boolean;
  className?: string;
  label?: string;
}

/** Live WebGL look for Ozomatic. Separate canvas from the shell background so the page can host its own stack. */
export function LookLayer({ lookId, opacity = 1, reduceMotion = false, className, label }: LookLayerProps) {
  const host = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const feedRef = useRef<OzoFeed | null>(null);
  const rafRef = useRef(0);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const canvas = document.createElement('canvas');
    canvas.className = className ?? 'ozo-matic-look';
    if (label) canvas.setAttribute('aria-label', label);
    else canvas.setAttribute('aria-hidden', 'true');
    el.append(canvas);
    let stage: Stage;
    try {
      stage = new Stage(canvas, {
        manual: true,
        scale: 0.55,
        pixelBudget: 1_200_000,
        reduce: reduceMotion,
        look: { watermark: false },
        veil: 0,
      });
    } catch {
      canvas.remove();
      return;
    }
    stageRef.current = stage;
    feedRef.current = new OzoFeed(stage.bus);
    if (lookId) stage.show(lookId);
    const loop = (now: number) => {
      rafRef.current = requestAnimationFrame(loop);
      if (document.hidden) return;
      feedRef.current?.step();
      stage.frame(now);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafRef.current);
      const gl = stage.gl;
      stage.dispose();
      loseContext(gl);
      stageRef.current = null;
      feedRef.current = null;
      canvas.remove();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !lookId) return;
    if (stage.state.a !== lookId) stage.show(lookId);
  }, [lookId]);

  useEffect(() => {
    stageRef.current?.setReduce(reduceMotion);
  }, [reduceMotion]);

  return (
    <div
      ref={host}
      className="ozo-matic-look-host"
      style={{ opacity: Math.max(0, Math.min(1, opacity)) }}
      data-look={lookId}
    />
  );
}
