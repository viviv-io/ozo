// Canvas draw helpers for Ozomatic still layers (effects + motion hosts). Pure enough to test mapUv; drawing stays here.

import { mapUv, type EffectSpec } from './effects';
import type { LayerTransform } from './motors';

/** Draw an image into a destination with effect UV remapping and a motor transform. */
export function drawStill(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  dest: { w: number; h: number },
  effect: EffectSpec,
  xf: LayerTransform,
  opacity: number,
): void {
  if (opacity <= 0.001) return;
  const w = dest.w, h = dest.h;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
  ctx.translate(w / 2, h / 2);
  ctx.rotate(xf.rotate);
  ctx.scale(xf.scale, xf.scale);
  ctx.translate(xf.tx * w * 0.5, xf.ty * h * 0.5);
  ctx.translate(-w / 2, -h / 2);

  if (effect.kind === 'none') {
    cover(ctx, img, w, h);
  } else {
    // Sample through a temp pattern: draw source, then remap via pixel walk on a scaled grid for speed.
    const step = Math.max(2, Math.floor(Math.min(w, h) / 180));
    const tw = Math.ceil(w / step), th = Math.ceil(h / step);
    const off = document.createElement('canvas');
    off.width = tw; off.height = th;
    const octx = off.getContext('2d');
    if (!octx) { cover(ctx, img, w, h); ctx.restore(); return; }
    octx.drawImage(img as CanvasImageSource, 0, 0, tw, th);
    const src = octx.getImageData(0, 0, tw, th);
    const out = octx.createImageData(tw, th);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const uv = mapUv({ x: (x + 0.5) / tw, y: (y + 0.5) / th }, effect);
        const sx = Math.min(tw - 1, Math.max(0, Math.floor(uv.x * tw)));
        const sy = Math.min(th - 1, Math.max(0, Math.floor(uv.y * th)));
        const si = (sy * tw + sx) * 4, di = (y * tw + x) * 4;
        out.data[di] = src.data[si]!;
        out.data[di + 1] = src.data[si + 1]!;
        out.data[di + 2] = src.data[si + 2]!;
        out.data[di + 3] = src.data[si + 3]!;
      }
    }
    octx.putImageData(out, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, 0, 0, w, h);
  }
  ctx.restore();
}

function cover(ctx: CanvasRenderingContext2D, img: CanvasImageSource, w: number, h: number): void {
  const iw = 'width' in img ? Number(img.width) || w : w;
  const ih = 'height' in img ? Number(img.height) || h : h;
  const scale = Math.max(w / Math.max(iw, 1), h / Math.max(ih, 1));
  const dw = iw * scale, dh = ih * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

export function blendModeFor(blend: string): GlobalCompositeOperation {
  switch (blend) {
    case 'add': return 'lighter';
    case 'screen': return 'screen';
    case 'multiply': return 'multiply';
    case 'mix': return 'source-over';
    default: return 'source-over';
  }
}
