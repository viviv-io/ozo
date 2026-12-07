/**
 * Album-art sampling.
 *
 * `sampleArtPixels` is pure and DOM-free so it can be tested with synthetic
 * pixel buffers. `sampleArtElement` is the browser adapter that paints an
 * image/canvas into a small offscreen canvas and feeds the pixels through it.
 * Tainted canvases (remote art without CORS) throw and are reported as "no
 * sample", in which case the visualizer falls back to the preset palette.
 */

import {
  clamp,
  clamp01,
  luminance,
  mixRgb,
  rotateHue,
  type Rgb,
} from './color';

export interface ArtStats {
  /** Mean perceptual brightness, 0..1. */
  brightness: number;
  /** Standard deviation of luminance, 0..1. */
  contrast: number;
  /** Rough edge density, 0..1. */
  busyness: number;
  /** Red-vs-blue bias, -1..1. */
  warmth: number;
}

export interface ArtSample {
  palette: [Rgb, Rgb, Rgb];
  stats: ArtStats;
}

interface Bucket {
  key: number;
  r: number;
  g: number;
  b: number;
  weight: number;
  count: number;
}

const MAX_DISTINCT_DISTANCE = 0.14;
const MAX_SAMPLES = 4096;

function normaliseColor(color: Rgb): Rgb {
  // Keep sampled colours usable as light sources: lift very dark art slightly
  // and pull very blown highlights off pure white.
  let { r, g, b } = color;
  const lum = luminance({ r, g, b });
  if (lum < 0.14) {
    const k = 0.14 / Math.max(lum, 0.001);
    r *= k;
    g *= k;
    b *= k;
  } else if (lum > 0.88) {
    const k = 0.88 / lum;
    r *= k;
    g *= k;
    b *= k;
  }
  // A touch more chroma than the photo so the feedback carries colour.
  const grey = luminance({ r, g, b });
  const boost = 1.14;
  return {
    r: clamp01(grey + (r - grey) * boost),
    g: clamp01(grey + (g - grey) * boost),
    b: clamp01(grey + (b - grey) * boost),
  };
}

/**
 * Extract a three-colour palette plus cheap image statistics from RGBA pixels.
 * Returns null for empty / fully transparent / fully black images.
 */
export function sampleArtPixels(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): ArtSample | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return null;

  const totalPixels = width * height;
  const step = Math.max(1, Math.floor(Math.sqrt(totalPixels / MAX_SAMPLES)));
  const buckets = new Map<number, Bucket>();

  let samples = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumLum = 0;
  let sumLumSq = 0;
  let sumEdge = 0;
  let edgeSamples = 0;

  for (let y = 0; y < height; y += step) {
    let previousLum = -1;
    for (let x = 0; x < width; x += step) {
      const offset = (y * width + x) * 4;
      const alpha = data[offset + 3] / 255;
      if (alpha < 0.08) continue;

      const r = (data[offset] / 255) * alpha;
      const g = (data[offset + 1] / 255) * alpha;
      const b = (data[offset + 2] / 255) * alpha;
      const lum = luminance({ r, g, b });

      samples += 1;
      sumR += r;
      sumG += g;
      sumB += b;
      sumLum += lum;
      sumLumSq += lum * lum;

      if (previousLum >= 0) {
        sumEdge += Math.abs(lum - previousLum);
        edgeSamples += 1;
      }
      previousLum = lum;

      if (lum < 0.025) continue;

      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max <= 0 ? 0 : (max - min) / max;
      // Favour colourful pixels but do not discard muted artwork entirely.
      const weight = 0.3 + sat * 1.4 + (lum > 0.04 && lum < 0.94 ? 0.2 : 0);
      const key = ((r * 7) << 6) | ((g * 7) << 3) | (b * 7);
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.r += r * weight;
        bucket.g += g * weight;
        bucket.b += b * weight;
        bucket.weight += weight;
        bucket.count += 1;
      } else {
        buckets.set(key, {
          key,
          r: r * weight,
          g: g * weight,
          b: b * weight,
          weight,
          count: 1,
        });
      }
    }
  }

  if (samples === 0) return null;
  const brightness = sumLum / samples;
  if (brightness < 0.012) return null;

  const candidates = [...buckets.values()]
    .map((bucket) => ({
      color: normaliseColor({
        r: bucket.r / bucket.weight,
        g: bucket.g / bucket.weight,
        b: bucket.b / bucket.weight,
      }),
      score: bucket.count * (bucket.weight / bucket.count),
    }))
    .sort((a, b) => b.score - a.score);

  const chosen: Rgb[] = [];
  for (const candidate of candidates) {
    if (chosen.length >= 3) break;
    if (chosen.some((color) => Math.hypot(
      color.r - candidate.color.r,
      color.g - candidate.color.g,
      color.b - candidate.color.b,
    ) < MAX_DISTINCT_DISTANCE)) {
      continue;
    }
    chosen.push(candidate.color);
  }

  const primary = chosen[0] ?? normaliseColor({ r: 0.35, g: 0.4, b: 0.55 });
  while (chosen.length < 3) {
    const index = chosen.length;
    const turn = index === 1 ? 0.035 : -0.045;
    const light = index === 1 ? 0.35 : -0.25;
    const shifted = rotateHue(primary, turn);
    chosen.push(normaliseColor(mixRgb(shifted, { r: 1, g: 1, b: 1 }, Math.max(0, light) * 0.4)));
  }

  chosen.sort((a, b) => luminance(a) - luminance(b));

  const variance = Math.max(0, sumLumSq / samples - brightness * brightness);

  const palette = [chosen[0], chosen[1], chosen[2]] as [Rgb, Rgb, Rgb];
  const stats: ArtStats = {
    brightness: clamp01(brightness),
    contrast: clamp(Math.sqrt(variance) * 2.4, 0, 1),
    busyness: clamp(edgeSamples > 0 ? (sumEdge / edgeSamples) * 2.6 : 0, 0, 1),
    warmth: clamp(((sumR - sumB) / samples) * 2.2, -1, 1),
  };

  return { palette, stats };
}

const canvasCache = new WeakMap<CanvasImageSource, HTMLCanvasElement>();
export const ART_SAMPLE_SIZE = 64;

/**
 * Browser adapter: draw the source (image, video, or canvas) cover-cropped into
 * a 64x64 canvas and sample it. Returns null when the source is not ready or
 * the canvas is tainted.
 */
export function sampleArtElement(source: CanvasImageSource | null): ArtSample | null {
  if (!source || typeof document === 'undefined') return null;
  try {
    let canvas = canvasCache.get(source);
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = ART_SAMPLE_SIZE;
      canvas.height = ART_SAMPLE_SIZE;
      canvasCache.set(source, canvas);
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, ART_SAMPLE_SIZE, ART_SAMPLE_SIZE);
    drawCover(ctx, source, ART_SAMPLE_SIZE, ART_SAMPLE_SIZE);
    const image = ctx.getImageData(0, 0, ART_SAMPLE_SIZE, ART_SAMPLE_SIZE);
    return sampleArtPixels(image.data, ART_SAMPLE_SIZE, ART_SAMPLE_SIZE);
  } catch {
    // Tainted canvas or a broken image: caller falls back to preset palette.
    return null;
  }
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  size: number,
  height: number,
): void {
  const width =
    'width' in source && typeof source.width === 'number'
      ? source.width
      : size;
  const sourceHeight =
    'height' in source && typeof source.height === 'number'
      ? source.height
      : height;
  if (!width || !sourceHeight) return;
  const scale = Math.max(size / width, height / sourceHeight);
  const drawWidth = width * scale;
  const drawHeight = sourceHeight * scale;
  ctx.drawImage(
    source,
    (size - drawWidth) / 2,
    (height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
}
