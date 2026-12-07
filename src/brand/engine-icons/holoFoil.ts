// The holo "negative" foil on a hovered engine icon: one small WebGL fragment shader, one context shared by every icon
// on the page. Our own look (inspired by the feel of holographic trading cards, no game's assets or shader): an
// iridescent foil in the viviv spectrum, diffraction stripes and sparkle that move with the tilt, drawn into the tile's
// own 2D canvas (which sits inside the tilted tile and blends with `difference`, so the icon goes negative under it).
//
// Cheap by design: the shared canvas renders only while at least one tile is attached (hovered or springing back),
// each tile's canvas is at most 192 device px, and idle icons are static SVG with no canvas at all. If WebGL is
// missing or the shader fails to compile, `foilRenderer()` returns null and EngineIcon falls back to a CSS foil.
// Colours follow the applied maia-ui theme (--accent, --accent-2, --track-4, --track-6; viviv dark gives the spectrum).

export interface FoilTile {
  canvas: HTMLCanvasElement;
  /** Pointer across the tile, 0..1. */
  x: number;
  y: number;
  /** 0..1 how engaged the tile is (springs in and out). */
  on: number;
  /** 0.2..1 from the Setup preference. */
  intensity: number;
  seed: number;
}

export const FOIL_MAX_PX = 192;
/** The viviv spectrum: ecto, violet, pink, amber. A theme may override with --engine-foil-1..4. */
export const FOIL_SPECTRUM = ['#7cf3ff', '#a99bff', '#ff8fd6', '#ffd59a'] as const;

export const FOIL_VERT = `attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;

export const FOIL_FRAG = `precision mediump float;
uniform vec2 u_res;uniform vec2 u_ptr;uniform float u_time;uniform float u_on;uniform float u_int;uniform float u_seed;
uniform vec3 u_c0;uniform vec3 u_c1;uniform vec3 u_c2;uniform vec3 u_c3;
float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7))+u_seed)*43758.5453);}
vec3 spec(float t){t=fract(t)*4.;
  vec3 a=mix(u_c0,u_c1,smoothstep(0.,1.,t));a=mix(a,u_c2,smoothstep(1.,2.,t));a=mix(a,u_c3,smoothstep(2.,3.,t));
  return mix(a,u_c0,smoothstep(3.,4.,t));}
void main(){
  vec2 uv=gl_FragCoord.xy/u_res;uv.y=1.-uv.y;
  vec2 q=uv*2.-1.;
  float d=box(q*(48./43.),vec2(1.),.56);
  float mask=1.-smoothstep(-.03,0.,d);
  vec2 ang=u_ptr-.5;
  float band=dot(uv-u_ptr,normalize(vec2(1.,.62)));
  vec3 foil=spec(band*1.35+(ang.x-ang.y)*1.1+u_time*.04);
  float st=.5+.5*sin((uv.x*.78+uv.y)*24.+(ang.x+ang.y)*14.);st=pow(st,4.);
  float sheen=exp(-5.5*length(uv-u_ptr));
  vec2 g=floor(uv*22.);float h=hash(g);
  float tw=step(.9,h)*pow(max(0.,sin(u_time*2.6+h*40.+ang.x*9.-ang.y*7.)),14.);
  vec2 f=fract(uv*22.)-.5;float star=tw*(smoothstep(.32,0.,length(f))+smoothstep(.06,0.,abs(f.x))*smoothstep(.45,0.,abs(f.y))+smoothstep(.06,0.,abs(f.y))*smoothstep(.45,0.,abs(f.x)));
  vec3 col=foil*(.7+.3*st)+sheen*.3+star*1.25;
  float a=clamp(mask*u_on*u_int*(.34+.14*st+.22*sheen+.7*star),0.,1.);
  gl_FragColor=vec4(col*a,a);
}`;

type GL = WebGLRenderingContext;

export interface FoilRenderer {
  attach(t: FoilTile): void;
  detach(t: FoilTile): void;
  /** Tiles attached right now (0 when idle). */
  readonly active: number;
  /** Frames drawn so far (for the perf check). */
  readonly frames: number;
}

const hex3 = (h: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  const n = m ? parseInt(m[1]!, 16) : 0xffffff;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] as const;
};

/** The theme token each foil colour follows when a maia-ui theme is applied (viviv dark gives exactly the spectrum). */
export const FOIL_THEME_VARS = ['--accent', '--accent-2', '--track-4', '--track-6'] as const;

/** Read the foil colours: an explicit --engine-foil-1..4, else the applied theme's accents (when a theme is on <html>),
 *  else the viviv spectrum. */
export function foilColours(read: (name: string) => string = cssVar, themed = hasTheme()): string[] {
  const hex = (v: string) => (/^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : null);
  return FOIL_SPECTRUM.map((c, i) => hex(read(`--engine-foil-${i + 1}`)) ?? (themed ? hex(read(FOIL_THEME_VARS[i]!)) : null) ?? c);
}
function hasTheme() {
  try { return typeof document !== 'undefined' && !!document.documentElement.dataset.theme; } catch { return false; }
}
function cssVar(name: string) {
  try { return getComputedStyle(document.documentElement).getPropertyValue(name); } catch { return ''; }
}

/** Compile and link the foil program. Returns null on any failure (no context, compile or link error). */
export function compileFoil(gl: GL | null): { prog: WebGLProgram; loc: (n: string) => WebGLUniformLocation | null } | null {
  if (!gl) return null;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('engine icons: foil shader did not compile', gl.getShaderInfoLog(s)); return null; }
    return s;
  };
  const vs = sh(gl.VERTEX_SHADER, FOIL_VERT), fs = sh(gl.FRAGMENT_SHADER, FOIL_FRAG);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('engine icons: foil program did not link', gl.getProgramInfoLog(prog)); return null; }
  return { prog, loc: (n) => gl.getUniformLocation(prog, n) };
}

/** Build a renderer on a canvas (injectable for tests). Null when WebGL or the shader is unavailable. */
export function createFoilRenderer(canvas: HTMLCanvasElement, raf: (f: FrameRequestCallback) => number = requestAnimationFrame, colours: () => string[] = () => foilColours()): FoilRenderer | null {
  let gl: GL | null = null;
  try {
    gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false }) as GL | null;
  } catch { gl = null; }
  const c = compileFoil(gl);
  if (!gl || !c) return null;
  const g = gl;
  g.useProgram(c.prog);
  const buf = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  const ap = g.getAttribLocation(c.prog, 'p');
  g.enableVertexAttribArray(ap);
  g.vertexAttribPointer(ap, 2, g.FLOAT, false, 0, 0);
  const U = { res: c.loc('u_res'), ptr: c.loc('u_ptr'), time: c.loc('u_time'), on: c.loc('u_on'), int: c.loc('u_int'), seed: c.loc('u_seed') };
  const paint = () => colours().forEach((hex, i) => g.uniform3fv(c.loc(`u_c${i}`), hex3(hex)));
  paint();
  g.clearColor(0, 0, 0, 0);

  const tiles = new Set<FoilTile>();
  const ctx2d = new WeakMap<FoilTile, CanvasRenderingContext2D | null>();
  let running = false, frames = 0;
  const t0 = performance.now();

  const frame = (now: number) => {
    if (!tiles.size) { running = false; return; }
    for (const t of tiles) {
      const w = t.canvas.width, h = t.canvas.height;
      if (!w || !h) continue;
      if (canvas.width < w) canvas.width = w;
      if (canvas.height < h) canvas.height = h;
      g.viewport(0, 0, w, h);
      g.clear(g.COLOR_BUFFER_BIT);
      g.uniform2f(U.res, w, h);
      g.uniform2f(U.ptr, t.x, t.y);
      g.uniform1f(U.time, (now - t0) / 1000);
      g.uniform1f(U.on, t.on);
      g.uniform1f(U.int, t.intensity);
      g.uniform1f(U.seed, t.seed);
      g.drawArrays(g.TRIANGLES, 0, 3);
      let x = ctx2d.get(t);
      if (x === undefined) { x = t.canvas.getContext('2d'); ctx2d.set(t, x); }
      if (x) { x.clearRect(0, 0, w, h); x.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h); }
    }
    frames++;
    raf(frame);
  };

  return {
    // Colours are re-read when a hover starts from idle, so a theme change shows on the next hover.
    attach(t) { if (!tiles.size) paint(); tiles.add(t); if (!running) { running = true; raf(frame); } },
    detach(t) { tiles.delete(t); },
    get active() { return tiles.size; },
    get frames() { return frames; },
  };
}

let shared: FoilRenderer | null | undefined;
/** The page's one foil renderer (made on first use), or null when WebGL or the shader is not available. */
export function foilRenderer(): FoilRenderer | null {
  if (shared !== undefined) return shared;
  try {
    shared = typeof document === 'undefined' ? null : createFoilRenderer(document.createElement('canvas'));
  } catch (e) {
    console.warn('engine icons: no WebGL foil, using the CSS foil', e);
    shared = null;
  }
  if (typeof window !== 'undefined') (window as unknown as { __engineFoil?: FoilRenderer | null }).__engineFoil = shared;
  return shared;
}
/** Tests: forget the shared renderer. */
export const resetFoilRenderer = () => { shared = undefined; };
