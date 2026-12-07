/**
 * Raw WebGL2 visualizer engine.
 *
 * Feedback ping-pong: each frame warps and decays the previous frame, injects
 * the live spectrum ring, then tone-maps to the canvas. Presets are blended by
 * interpolating every parameter (see `blend.ts`), and album-art meld is eased
 * so changing tracks or toggling meld never hard-cuts the palette.
 */

import type { ArtSample, ArtStats } from '../color/art';
import { clamp01, type Palette } from '../color/color';
import type { AudioFrame, AudioSource } from '../audio/types';
import { SPECTRUM_SIZE } from '../audio/types';
import {
  blendPreset,
  nextPresetIndex,
  smoothstep,
} from './blend';
import { meldPreset } from './meld';
import {
  PRESETS,
  PRESET_BLEND_SECONDS,
  PRESET_HOLD_SECONDS,
  type Preset,
} from './presets';
import { DISPLAY_FRAGMENT, FULLSCREEN_VERTEX, WARP_FRAGMENT } from './shaders';

export interface EngineSettings {
  motion: number;
  wave: number;
  autoAdvance: boolean;
  reducedMotion: boolean;
  meld: boolean;
  // starfield change to the snapshot: a frame-rate cap, a resolution cap and a pause (a still frame).
  /** Frames per second at most (default: every display frame). */
  maxFps?: number;
  /** Render scale at most, in device pixels per CSS pixel (phones use less). */
  maxScale?: number;
  /** Hold the last frame: no more animation frames are requested until unpaused. */
  paused?: boolean;
}

export interface PresetInfo {
  index: number;
  name: string;
  total: number;
}

export interface EngineOptions extends EngineSettings {
  source: AudioSource;
  art: ArtSample | null;
  onPresetChange?: (info: PresetInfo) => void;
}

interface RenderTarget {
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
  width: number;
  height: number;
}

type Uniforms = Record<string, WebGLUniformLocation | null>;

const WARP_UNIFORMS = [
  'uPrev',
  'uWave',
  'uNoise',
  'uResolution',
  'uTime',
  'uAspect',
  'uZoom',
  'uRotate',
  'uSwirl',
  'uDecay',
  'uWaveAmp',
  'uGlow',
  'uEnergy',
  'uBeat',
  'uPointer',
  'uColorA',
  'uColorB',
  'uColorC',
  'uMirror',
  'uTunnel',
  'uTorus',
  'uScope',
] as const;

const NOISE_SIZE = 256;

const DISPLAY_UNIFORMS = [
  'uResult',
  'uResolution',
  'uAspect',
  'uTime',
  'uSaturation',
  'uContrast',
  'uVignette',
  'uGrain',
  'uMeld',
  'uTint',
] as const;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Could not create shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'unknown shader error';
    gl.deleteShader(shader);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext, fragmentSource: string): WebGLProgram {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, FULLSCREEN_VERTEX);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) throw new Error('Could not create program');
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? 'unknown link error';
    gl.deleteProgram(program);
    throw new Error(`Program link failed: ${log}`);
  }
  return program;
}

function getUniforms(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  names: readonly string[],
): Uniforms {
  const uniforms: Uniforms = {};
  for (const name of names) uniforms[name] = gl.getUniformLocation(program, name);
  return uniforms;
}

export class VisualizerEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly source: AudioSource;
  private readonly warpProgram: WebGLProgram;
  private readonly displayProgram: WebGLProgram;
  private readonly warpUniforms: Uniforms;
  private readonly displayUniforms: Uniforms;
  private readonly vao: WebGLVertexArrayObject;
  private readonly waveTexture: WebGLTexture;
  private readonly noiseTexture: WebGLTexture;
  private readonly floatTargets: boolean;
  private readonly waveData = new Uint8Array(SPECTRUM_SIZE * 4);
  private readonly smoothedSpectrum = new Float32Array(SPECTRUM_SIZE);
  private readonly resizeObserver: ResizeObserver;

  private targetA: RenderTarget | null = null;
  private targetB: RenderTarget | null = null;
  private needsResize = true;
  private raf = 0;
  private lastTime = 0;
  private time = 0;
  private frame: AudioFrame;
  private settings: EngineSettings;
  private art: ArtSample | null;
  private meldMix = 0;
  private smoothedPalette: Palette | null = null;
  private smoothedStats: ArtStats | null = null;
  private beat = 0;
  private energy = 0;
  private pointer = { x: 0.5, y: 0.5 };
  private pointerTarget = { x: 0.5, y: 0.5 };
  private pointerIdle = 0;

  private base: Preset = PRESETS[0];
  private baseIndex = 0;
  private target: Preset | null = null;
  private targetIndex = -1;
  private blendT = 1;
  private cycle = 0;
  private onPresetChange?: (info: PresetInfo) => void;
  private disposed = false;
  private contextLost = false;

  constructor(canvas: HTMLCanvasElement, options: EngineOptions) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.source = options.source;
    this.settings = {
      motion: options.motion,
      wave: options.wave,
      autoAdvance: options.autoAdvance,
      reducedMotion: options.reducedMotion,
      meld: options.meld,
      maxFps: options.maxFps, maxScale: options.maxScale, paused: options.paused, // starfield change to the snapshot
    };
    this.art = options.art;
    this.onPresetChange = options.onPresetChange;
    this.frame = this.source.getFrame();
    this.floatTargets = Boolean(gl.getExtension('EXT_color_buffer_float'));

    this.warpProgram = createProgram(gl, WARP_FRAGMENT);
    this.displayProgram = createProgram(gl, DISPLAY_FRAGMENT);
    this.warpUniforms = getUniforms(gl, this.warpProgram, WARP_UNIFORMS);
    this.displayUniforms = getUniforms(gl, this.displayProgram, DISPLAY_UNIFORMS);

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('Could not create vertex array');
    this.vao = vao;

    const waveTexture = gl.createTexture();
    if (!waveTexture) throw new Error('Could not create wave texture');
    this.waveTexture = waveTexture;
    gl.bindTexture(gl.TEXTURE_2D, waveTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      SPECTRUM_SIZE,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.waveData,
    );
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    const noiseTexture = gl.createTexture();
    if (!noiseTexture) throw new Error('Could not create noise texture');
    this.noiseTexture = noiseTexture;
    const noiseData = new Uint8Array(NOISE_SIZE * NOISE_SIZE * 4);
    for (let i = 0; i < noiseData.length; i += 1) {
      noiseData[i] = Math.floor(Math.random() * 256);
    }
    gl.bindTexture(gl.TEXTURE_2D, noiseTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      NOISE_SIZE,
      NOISE_SIZE,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      noiseData,
    );

    if (this.art) this.seedArt(this.art);

    this.resizeObserver = new ResizeObserver(() => {
      this.needsResize = true;
    });
    this.resizeObserver.observe(canvas);
    window.addEventListener('resize', this.onWindowResize);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('webglcontextlost', this.onContextLost);

    this.resize();
    this.lastTime = performance.now();
    this.emitPreset(0);
    this.raf = requestAnimationFrame(this.loop);
  }

  updateSettings(patch: Partial<EngineSettings>): void {
    const scale = this.settings.maxScale;
    this.settings = { ...this.settings, ...patch };
    // starfield change to the snapshot: a new scale resizes; unpausing asks for frames again.
    if (this.settings.maxScale !== scale) this.needsResize = true;
    if (!this.settings.paused && !this.raf && !this.disposed && !this.contextLost) {
      this.lastTime = performance.now();
      this.raf = requestAnimationFrame(this.loop);
    }
  }

  /** starfield change to the snapshot: run `frames` steps at once (develops a still frame under Reduce Motion). */
  settle(frames = 90, dt = 1 / 30): void {
    if (this.disposed || this.contextLost) return;
    if (this.needsResize) { this.needsResize = false; this.resize(); }
    if (!this.targetA || !this.targetB) return;
    for (let i = 0; i < frames; i += 1) { this.update(dt); this.render(dt); }
  }

  setArt(sample: ArtSample | null): void {
    this.art = sample;
    if (sample) this.seedArt(sample);
  }

  nextPreset(): void {
    this.beginAdvance();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.onWindowResize);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);

    const gl = this.gl;
    this.destroyTarget(this.targetA);
    this.destroyTarget(this.targetB);
    this.targetA = null;
    this.targetB = null;
    gl.deleteTexture(this.waveTexture);
    gl.deleteTexture(this.noiseTexture);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.warpProgram);
    gl.deleteProgram(this.displayProgram);
  }

  private seedArt(sample: ArtSample): void {
    if (!this.smoothedPalette) {
      this.smoothedPalette = [
        { ...sample.palette[0] },
        { ...sample.palette[1] },
        { ...sample.palette[2] },
      ];
      this.smoothedStats = { ...sample.stats };
    }
  }

  private emitPreset(index: number): void {
    const preset = PRESETS[index];
    if (!preset) return;
    this.onPresetChange?.({ index, name: preset.name, total: PRESETS.length });
  }

  private currentPreset(): Preset {
    if (this.target && this.blendT < 1) {
      return blendPreset(this.base, this.target, smoothstep(this.blendT));
    }
    return this.base;
  }

  // Maia change to the snapshot: blend smoothly to any preset object (Maia builds its own from Moss tokens and agent status).
  private blendSeconds = PRESET_BLEND_SECONDS;
  setPreset(preset: Preset, seconds = PRESET_BLEND_SECONDS): void {
    this.base = this.currentPreset();
    this.target = preset;
    this.blendT = 0;
    this.blendSeconds = Math.max(0.05, seconds);
    this.cycle = 0;
  }

  private beginAdvance(): void {
    if (PRESETS.length < 2) return;
    const next = nextPresetIndex(
      this.target ? this.targetIndex : this.baseIndex,
      PRESETS.length,
    );
    this.blendSeconds = PRESET_BLEND_SECONDS;
    // Flatten any in-flight blend into the new base so the transition never jumps.
    if (this.target) {
      this.base = this.currentPreset();
      this.baseIndex = this.targetIndex;
    }
    this.target = PRESETS[next];
    this.targetIndex = next;
    this.blendT = 0;
    this.cycle = 0;
    this.emitPreset(next);
  }

  private advanceClock(dt: number): void {
    if (this.target) {
      this.blendT = Math.min(1, this.blendT + dt / this.blendSeconds);
      if (this.blendT >= 1) {
        this.base = this.target;
        this.baseIndex = this.targetIndex;
        this.target = null;
        this.blendT = 1;
        this.cycle = 0;
      }
      return;
    }
    if (this.settings.autoAdvance && !this.settings.reducedMotion) {
      this.cycle += dt;
      if (this.cycle >= PRESET_HOLD_SECONDS) this.beginAdvance();
    }
  }

  private smoothArt(dt: number): void {
    const want = this.settings.meld && this.art ? 1 : 0;
    this.meldMix += (want - this.meldMix) * Math.min(1, dt * 2.4);
    if (this.meldMix < 0.0005) this.meldMix = 0;
    if (this.meldMix > 0.9995) this.meldMix = 1;

    if (!this.art) return;
    const k = Math.min(1, dt * 1.8);
    const targetPalette = this.art.palette;
    if (!this.smoothedPalette) {
      this.seedArt(this.art);
    }
    if (!this.smoothedPalette) return;
    for (let i = 0; i < 3; i += 1) {
      const from = this.smoothedPalette[i];
      const to = targetPalette[i];
      from.r += (to.r - from.r) * k;
      from.g += (to.g - from.g) * k;
      from.b += (to.b - from.b) * k;
    }
    const stats = this.smoothedStats ?? { ...this.art.stats };
    const target = this.art.stats;
    stats.brightness += (target.brightness - stats.brightness) * k;
    stats.contrast += (target.contrast - stats.contrast) * k;
    stats.busyness += (target.busyness - stats.busyness) * k;
    stats.warmth += (target.warmth - stats.warmth) * k;
    this.smoothedStats = stats;
  }

  private effectivePreset(): Preset {
    const preset = this.currentPreset();
    if (!this.art || !this.smoothedPalette || !this.smoothedStats || this.meldMix <= 0) {
      return preset;
    }
    return meldPreset(
      preset,
      { palette: this.smoothedPalette, stats: this.smoothedStats },
      // Art leads, but keep a little of the preset's own palette so preset
      // changes remain visible while meld is on.
      this.meldMix * 0.8,
    );
  }

  private update(dt: number): void {
    this.frame = this.source.getFrame();

    // Asymmetric smoothing: transients arrive quickly, tails relax slowly.
    const rise = 1 - Math.exp(-dt / 0.045);
    const fall = 1 - Math.exp(-dt / 0.26);
    for (let i = 0; i < SPECTRUM_SIZE; i += 1) {
      const target = this.frame.spectrum[i] ?? 0;
      const current = this.smoothedSpectrum[i];
      const k = target > current ? rise : fall;
      this.smoothedSpectrum[i] = current + (target - current) * k;
    }

    const beatK = 1 - Math.exp(-dt / 0.085);
    this.beat += (this.frame.beat.strength - this.beat) * beatK;
    this.energy += (this.frame.level - this.energy) * (1 - Math.exp(-dt / 0.12));

    this.advanceClock(dt);
    this.smoothArt(dt);

    const preset = this.currentPreset();
    const speed = preset.speed * this.settings.motion;
    const reduced = this.settings.reducedMotion ? 0.4 : 1;
    this.time += dt * speed * reduced;

    // With no pointer input the current drifts on its own, so the field keeps
    // moving like water rather than freezing around the last mouse position.
    this.pointerIdle += dt;
    if (this.pointerIdle > 2.5) {
      this.pointerTarget.x = 0.5 + Math.sin(this.time * 0.17) * 0.22;
      this.pointerTarget.y = 0.5 + Math.cos(this.time * 0.13) * 0.16;
    }

    const ease = 1 - Math.exp(-dt * 2.4);
    this.pointer.x += (this.pointerTarget.x - this.pointer.x) * ease;
    this.pointer.y += (this.pointerTarget.y - this.pointer.y) * ease;
  }

  private loop = (now: number): void => {
    if (this.disposed || this.contextLost) return;
    // starfield change to the snapshot: paused holds the frame and stops asking for frames; maxFps skips frames.
    if (this.settings.paused) { this.raf = 0; return; }
    this.raf = requestAnimationFrame(this.loop);
    if (document.hidden) {
      this.lastTime = now;
      return;
    }
    if (this.settings.maxFps && now - this.lastTime < 1000 / this.settings.maxFps - 2) return;
    if (this.needsResize) {
      this.needsResize = false;
      this.resize();
    }
    if (!this.targetA || !this.targetB) return;

    const raw = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(0.05, Math.max(0.0005, Number.isFinite(raw) ? raw : 1 / 60));

    this.update(dt);
    this.render(dt);
  };

  private resize(): void {
    const cssWidth = this.canvas.clientWidth || window.innerWidth;
    const cssHeight = this.canvas.clientHeight || window.innerHeight;
    if (cssWidth <= 0 || cssHeight <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const pixelBudget = 2_600_000;
    const budgetScale = Math.sqrt(pixelBudget / Math.max(1, cssWidth * cssHeight));
    const scale = Math.min(dpr, 1.75, budgetScale, this.settings.maxScale ?? Infinity);
    const width = Math.max(2, Math.round(cssWidth * scale));
    const height = Math.max(2, Math.round(cssHeight * scale));
    if (this.canvas.width === width && this.canvas.height === height && this.targetA) {
      return;
    }

    this.canvas.width = width;
    this.canvas.height = height;
    this.destroyTarget(this.targetA);
    this.destroyTarget(this.targetB);
    this.targetA = this.createTarget(width, height);
    this.targetB = this.createTarget(width, height);
  }

  private createTarget(width: number, height: number): RenderTarget {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error('Could not create render texture');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      this.floatTargets ? gl.RGBA16F : gl.RGBA8,
      width,
      height,
      0,
      gl.RGBA,
      this.floatTargets ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null,
    );

    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) throw new Error('Could not create framebuffer');
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0,
    );
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Framebuffer is incomplete');
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.clearColor(0, 0, 0, 1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    return { framebuffer, texture, width, height };
  }

  private destroyTarget(target: RenderTarget | null): void {
    if (!target) return;
    this.gl.deleteFramebuffer(target.framebuffer);
    this.gl.deleteTexture(target.texture);
  }

  private updateWaveTexture(): void {
    const gl = this.gl;
    const spectrum = this.smoothedSpectrum;
    for (let i = 0; i < SPECTRUM_SIZE; i += 1) {
      const value = Math.round(clamp01(spectrum[i] ?? 0) * 255);
      const offset = i * 4;
      this.waveData[offset] = value;
      this.waveData[offset + 1] = value;
      this.waveData[offset + 2] = value;
      this.waveData[offset + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.waveTexture);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      SPECTRUM_SIZE,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.waveData,
    );
  }

  private render(dt: number): void {
    const gl = this.gl;
    const a = this.targetA;
    const b = this.targetB;
    if (!a || !b) return;

    const preset = this.effectivePreset();
    const width = a.width;
    const height = a.height;
    const aspect = width / height;
    const reduced = this.settings.reducedMotion;
    const frameScale = dt * 60 * this.settings.motion * (reduced ? 0.35 : 1);
    const idle = 0.032 + 0.016 * Math.sin(this.time * 0.6);
    const energy = Math.max(this.energy, idle);
    const decay = Math.pow(preset.decay, dt * 60);
    const palette = preset.palette;

    this.updateWaveTexture();

    // Pass 1: warp previous feedback into the other target and inject waves.
    gl.bindFramebuffer(gl.FRAMEBUFFER, b.framebuffer);
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.warpProgram);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, a.texture);
    gl.uniform1i(this.warpUniforms.uPrev, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.waveTexture);
    gl.uniform1i(this.warpUniforms.uWave, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.noiseTexture);
    gl.uniform1i(this.warpUniforms.uNoise, 2);

    gl.uniform2f(this.warpUniforms.uResolution, width, height);
    gl.uniform1f(this.warpUniforms.uTime, this.time);
    gl.uniform1f(this.warpUniforms.uAspect, aspect);
    gl.uniform1f(this.warpUniforms.uZoom, preset.zoom * frameScale);
    gl.uniform1f(this.warpUniforms.uRotate, preset.rotation * frameScale);
    gl.uniform1f(this.warpUniforms.uSwirl, preset.swirl * (reduced ? 0.5 : 1));
    gl.uniform1f(this.warpUniforms.uDecay, decay);
    gl.uniform1f(
      this.warpUniforms.uWaveAmp,
      preset.waveAmp * this.settings.wave * (reduced ? 0.75 : 1),
    );
    gl.uniform1f(this.warpUniforms.uGlow, preset.glow);
    gl.uniform1f(this.warpUniforms.uEnergy, energy);
    gl.uniform1f(this.warpUniforms.uBeat, this.beat);
    gl.uniform2f(this.warpUniforms.uPointer, this.pointer.x, this.pointer.y);
    gl.uniform3f(this.warpUniforms.uColorA, palette[0].r, palette[0].g, palette[0].b);
    gl.uniform3f(this.warpUniforms.uColorB, palette[1].r, palette[1].g, palette[1].b);
    gl.uniform3f(this.warpUniforms.uColorC, palette[2].r, palette[2].g, palette[2].b);
    gl.uniform1f(this.warpUniforms.uMirror, preset.mirror);
    gl.uniform1f(this.warpUniforms.uTunnel, preset.tunnel);
    gl.uniform1f(this.warpUniforms.uScope, preset.scope);
    gl.uniform1f(this.warpUniforms.uTorus, preset.torus);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Pass 2: tone-map the result to the canvas.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.displayProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, b.texture);
    gl.uniform1i(this.displayUniforms.uResult, 0);
    gl.uniform2f(this.displayUniforms.uResolution, width, height);
    gl.uniform1f(this.displayUniforms.uAspect, aspect);
    gl.uniform1f(this.displayUniforms.uTime, this.time);
    gl.uniform1f(this.displayUniforms.uSaturation, preset.saturation);
    gl.uniform1f(this.displayUniforms.uContrast, preset.contrast);
    gl.uniform1f(this.displayUniforms.uVignette, preset.vignette);
    gl.uniform1f(this.displayUniforms.uGrain, reduced ? 0.006 : 0.014);
    gl.uniform1f(this.displayUniforms.uMeld, this.art ? this.meldMix : 0);
    gl.uniform3f(
      this.displayUniforms.uTint,
      palette[1].r,
      palette[1].g,
      palette[1].b,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    // Swap feedback buffers.
    this.targetA = b;
    this.targetB = a;
  }

  private onWindowResize = (): void => {
    this.needsResize = true;
  };

  private onVisibilityChange = (): void => {
    if (!document.hidden) this.lastTime = performance.now();
  };

  private onPointerMove = (event: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerIdle = 0;
    this.pointerTarget.x = clamp01((event.clientX - rect.left) / rect.width);
    this.pointerTarget.y = clamp01(1 - (event.clientY - rect.top) / rect.height);
  };

  // Maia change to the snapshot: the canvas sits behind OpenCode's iframe and gets no pointer events, so the page feeds them in.
  /** x, y in 0..1 across the canvas, y down from the top. */
  setPointer(x: number, y: number): void {
    this.pointerIdle = 0;
    this.pointerTarget.x = clamp01(x);
    this.pointerTarget.y = clamp01(1 - y);
  }
  releasePointer(): void { this.onPointerLeave(); }

  private onPointerLeave = (): void => {
    this.pointerTarget.x = 0.5;
    this.pointerTarget.y = 0.5;
  };

  private onContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    cancelAnimationFrame(this.raf);
  };
}
