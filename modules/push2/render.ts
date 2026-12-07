// Push 2 in senes: from the controller's LED picture to bytes (palette SysEx first, then only the LEDs that changed),
// and the 960 x 160 display drawn on any 2D canvas context. No DOM globals: the session passes the context in.
import { Push2LedFrame, push2AnimationChannel } from '@quasar/push-mapper';
import { PalettePlan, type Rgb } from './colors';
import type { EncoderLabel, LedPicture, Push2Controller, SenesExtras, SenesModel } from './controller';
import { NOTE_NAMES, noteName, padToNote } from './layout';

/**
 * Sends a picture: new palette entries (and one reapply) through `sysex`, then the LED changes through the frame.
 * Pulses are capped at 3 Hz on the device's clock and become steady under Reduce Motion.
 */
export function writeLeds(p: LedPicture, plan: PalettePlan, frame: Push2LedFrame, sysex: (b: Uint8Array) => void, reduceMotion: boolean): void {
  const anim = push2AnimationChannel('pulse', { reduceMotion, maxHz: 3 });
  const set: [Parameters<Push2LedFrame['set']>[0], number, number, number][] = [];
  const add = (target: Parameters<Push2LedFrame['set']>[0], s: LedPicture['pads'] extends Map<number, infer L> ? L : never) => {
    const color = plan.index(s.rgb, s.level);
    const animated = s.anim === 'pulse' && anim !== 0;
    const from = animated && s.from ? plan.index(s.from.rgb, s.from.level) : 0;
    set.push([target, color, animated ? anim : 0, from]);
  };
  for (const [note, s] of p.pads) add({ kind: 'pad', note }, s);
  for (const [cc, s] of p.buttons) add({ kind: 'button', cc }, s);
  for (const b of plan.take()) sysex(b);
  for (const [t, c, ch, from] of set) frame.set(t, c, ch, from);
  frame.flush();
}

/* ---- the display ---------------------------------------------------------------------------------------------- */

export const W = 960, H = 160, COL = 120;
type Ctx2D = Pick<CanvasRenderingContext2D, 'fillStyle' | 'strokeStyle' | 'font' | 'textBaseline' | 'textAlign' | 'lineWidth' | 'fillRect' | 'fillText' | 'strokeRect' | 'save' | 'restore' | 'beginPath' | 'rect' | 'clip'>;

const css = (rgb: Rgb, a = 1) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
const INK = '#e8e6f0', MUTED = '#8a879a', BG = '#000';

function text(ctx: Ctx2D, s: string, x: number, y: number, w: number, font: string, color: string): void {
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y - 2, w, 24); ctx.clip();
  ctx.font = font; ctx.fillStyle = color; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  ctx.fillText(s, x, y);
  ctx.restore();
}

/**
 * One frame: encoder labels and values along the top (over the encoders), each track's name, playing clip and level
 * in its column, a status line, and the track names along the bottom (over the buttons that select them).
 */
export function drawDisplay(ctx: Ctx2D, model: SenesModel, c: Push2Controller, extras: Pick<SenesExtras, 'trackRgb'>, level: (t: number) => number): void {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  const song = model.song;
  const v = model.view();
  const labels: EncoderLabel[] = c.encoderLabels();
  for (let i = 0; i < 8; i++) {
    const x = i * COL + 6, cw = COL - 12;
    const t = c.bank.track + i;
    const tr = song.tracks[t];
    const lab = labels[i]!;
    // encoder label, value and a bar
    if (lab.label) {
      text(ctx, lab.label, x, 4, cw, '13px sans-serif', c.isTouched(i) ? INK : MUTED);
      text(ctx, lab.value, x, 20, cw, 'bold 15px sans-serif', INK);
      ctx.fillStyle = '#26242e'; ctx.fillRect(x, 40, cw, 4);
      ctx.fillStyle = c.encMode === 'device' ? '#c8c4ff' : tr ? css(extras.trackRgb(t)) : INK;
      ctx.fillRect(x, 40, Math.round(cw * Math.max(0, Math.min(1, lab.unit))), 4);
    }
    if (!tr) continue;
    const rgb = extras.trackRgb(t);
    const tv = v.tracks[t];
    const playing = tv?.playing ? song.clips[song.slots[t]?.[tv.playing.scene] ?? '']?.name ?? '' : '';
    const queued = tv && typeof tv.next === 'object' && tv.next ? song.clips[song.slots[t]?.[tv.next.scene] ?? '']?.name ?? '' : '';
    text(ctx, playing ? `▶ ${playing}` : queued ? `… ${queued}` : '■', x, 60, cw, '14px sans-serif', playing ? INK : MUTED);
    if (model.muted[t]) text(ctx, 'muted', x, 80, cw, '12px sans-serif', MUTED);
    else if (model.soloed[t]) text(ctx, 'solo', x, 80, cw, '12px sans-serif', '#7fb2ff');
    // level meter
    const lv = Math.max(0, Math.min(1, level(t)));
    ctx.fillStyle = '#1a1920'; ctx.fillRect(x + cw - 6, 60, 6, 46);
    ctx.fillStyle = css(rgb); ctx.fillRect(x + cw - 6, 60 + 46 * (1 - lv), 6, 46 * lv);
    // track name over its lower button
    const sel = t === c.selectedTrack;
    ctx.fillStyle = sel ? css(rgb, 0.9) : css(rgb, 0.25);
    ctx.fillRect(i * COL + 2, H - 26, COL - 4, 24);
    text(ctx, tr.name, x, H - 22, cw, `${sel ? 'bold ' : ''}14px sans-serif`, sel ? '#000' : INK);
  }
  // status line
  const mode = c.padMode === 'note'
    ? `Note · ${NOTE_NAMES[c.layout.root]} ${c.layout.scale} · from ${noteName(padToNote(36, c.layout) ?? 0)}`
    : `Session · tracks ${c.bank.track + 1}–${Math.min(song.tracks.length, c.bank.track + 8)} · scenes ${c.bank.scene + 1}–${Math.min(song.scenes.length, c.bank.scene + 8)}`;
  const enc = c.encMode === 'device' ? `Device ${song.tracks[c.selectedTrack]?.name ?? ''} p${c.devicePage + 1}/${Math.max(1, c.devicePages())}` : 'Mix';
  const rec = model.recording ? ' · REC' : '';
  text(ctx, `${song.name} · ${song.bpm} BPM${rec} · ${mode} · ${enc}${c.notice ? ` · ${c.notice}` : ''}`, 6, 112, W - 12, '13px sans-serif', MUTED);
}
