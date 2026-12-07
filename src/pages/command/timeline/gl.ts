// The timeline's WebGL layer (raw WebGL 1, no library): a nebula backdrop in the viviv spectrum, lines (grid, lanes,
// the worldline through the features, the Today beam) and glowing points. The page works out every position on the
// CPU each frame (a few hundred features and stars), so the GPU only fills pixels: three draw calls a frame.

const BG_VS = `attribute vec2 p; varying vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
// A slow, dark nebula: three soft lobes in ecto, violet and pink drifting with time and the parallax offset, plus a
// faint vignette. Cheap (no loops), so it costs little at full screen.
const BG_FS = `precision mediump float;
varying vec2 uv; uniform float t; uniform vec2 par; uniform vec2 res; uniform float fold;
float lobe(vec2 q, vec2 c, float r){ float d = length(q - c); return exp(-d * d / (r * r)); }
void main(){
  vec2 q = uv; q.x *= res.x / res.y;
  vec2 o = par * 0.04;
  float a = lobe(q, vec2(0.35 * res.x / res.y + sin(t * 0.05) * 0.1, 0.72) + o, 0.55);
  float b = lobe(q, vec2(0.85 * res.x / res.y + cos(t * 0.04) * 0.12, 0.3) + o * 0.6, 0.6);
  float c = lobe(q, vec2(0.6 * res.x / res.y, 0.05 + sin(t * 0.03) * 0.08) + o * 0.3, 0.5);
  vec3 col = vec3(0.016, 0.02, 0.04);
  col += vec3(0.486, 0.953, 1.0) * a * 0.075;
  col += vec3(0.663, 0.608, 1.0) * b * (0.07 + fold * 0.05);
  col += vec3(1.0, 0.561, 0.839) * c * 0.05;
  float v = smoothstep(1.25, 0.25, length(uv - 0.5) * 1.6);
  gl_FragColor = vec4(col * (0.55 + 0.45 * v), 1.0);
}`;
const LINE_VS = `attribute vec2 p; attribute vec4 c; varying vec4 vc; void main(){ vc = c; gl_Position = vec4(p, 0.0, 1.0); }`;
const LINE_FS = `precision mediump float; varying vec4 vc; void main(){ gl_FragColor = vec4(vc.rgb * vc.a, vc.a); }`;
const PT_VS = `attribute vec2 p; attribute float size; attribute vec4 c; attribute float shape;
varying vec4 vc; varying float vs; void main(){ vc = c; vs = shape; gl_PointSize = size; gl_Position = vec4(p, 0.0, 1.0); }`;
// shape: 0 a full glow, 1 ring and core (in progress), 2 a ring that pulses (waiting on you; the pulse comes in
// through the size and alpha the page sends), 3 a faint ring (not checked in Live), 4 a star.
const PT_FS = `precision mediump float; varying vec4 vc; varying float vs;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float halo = exp(-d * d * 5.0) * 0.55;
  float core = smoothstep(0.32, 0.0, d);
  float ring = smoothstep(0.09, 0.0, abs(d - 0.62));
  float a;
  if (vs < 0.5) a = core + halo;
  else if (vs < 1.5) a = ring * 0.9 + smoothstep(0.18, 0.0, d) + halo * 0.6;
  else if (vs < 2.5) a = ring + core * 0.7 + halo;
  else if (vs < 3.5) a = ring * 0.6 + halo * 0.35;
  else a = smoothstep(1.0, 0.0, d);
  a *= vc.a;
  gl_FragColor = vec4(vc.rgb * a, a);
}`;

function program(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  return p;
}

/** Floats per vertex in the buffers the page fills. */
export const LINE_STRIDE = 6;  // x, y (clip), r, g, b, a
export const POINT_STRIDE = 8; // x, y (clip), size (device px), r, g, b, a, shape

export class SpaceGL {
  private gl: WebGLRenderingContext;
  private bg: WebGLProgram; private line: WebGLProgram; private pt: WebGLProgram;
  private quad: WebGLBuffer; private lineBuf: WebGLBuffer; private ptBuf: WebGLBuffer;
  private u: Record<string, WebGLUniformLocation | null>;
  readonly maxPoint: number;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL is not available');
    this.gl = gl;
    this.bg = program(gl, BG_VS, BG_FS); this.line = program(gl, LINE_VS, LINE_FS); this.pt = program(gl, PT_VS, PT_FS);
    this.quad = gl.createBuffer()!; this.lineBuf = gl.createBuffer()!; this.ptBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.u = { t: gl.getUniformLocation(this.bg, 't'), par: gl.getUniformLocation(this.bg, 'par'), res: gl.getUniformLocation(this.bg, 'res'), fold: gl.getUniformLocation(this.bg, 'fold') };
    this.maxPoint = (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array)[1] ?? 64;
  }

  private on: number[] = [];
  /** Turns off the last draw's attribute arrays, so one program never sees another's (smaller) buffer. */
  private off() { this.on.forEach((l) => this.gl.disableVertexAttribArray(l)); this.on = []; }
  private attrib(p: WebGLProgram, name: string, size: number, stride: number, offset: number) {
    const gl = this.gl, loc = gl.getAttribLocation(p, name);
    if (loc < 0) return;
    gl.enableVertexAttribArray(loc); this.on.push(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, offset * 4);
  }

  frame(w: number, h: number, t: number, parX: number, parY: number, fold: number, lines: Float32Array, lineCount: number, pts: Float32Array, ptCount: number) {
    const gl = this.gl;
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(this.bg);
    gl.uniform1f(this.u.t, t); gl.uniform2f(this.u.par, parX, parY); gl.uniform2f(this.u.res, w, h); gl.uniform1f(this.u.fold, fold);
    this.off();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    this.attrib(this.bg, 'p', 2, 2, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE); // additive light
    if (lineCount) {
      gl.useProgram(this.line); this.off();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, lines.subarray(0, lineCount * LINE_STRIDE), gl.DYNAMIC_DRAW);
      this.attrib(this.line, 'p', 2, LINE_STRIDE, 0); this.attrib(this.line, 'c', 4, LINE_STRIDE, 2);
      gl.drawArrays(gl.LINES, 0, lineCount);
    }
    if (ptCount) {
      gl.useProgram(this.pt); this.off();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ptBuf);
      gl.bufferData(gl.ARRAY_BUFFER, pts.subarray(0, ptCount * POINT_STRIDE), gl.DYNAMIC_DRAW);
      this.attrib(this.pt, 'p', 2, POINT_STRIDE, 0); this.attrib(this.pt, 'size', 1, POINT_STRIDE, 2);
      this.attrib(this.pt, 'c', 4, POINT_STRIDE, 3); this.attrib(this.pt, 'shape', 1, POINT_STRIDE, 7);
      gl.drawArrays(gl.POINTS, 0, ptCount);
    }
  }

  dispose() {
    const gl = this.gl;
    [this.quad, this.lineBuf, this.ptBuf].forEach((b) => gl.deleteBuffer(b));
    [this.bg, this.line, this.pt].forEach((p) => gl.deleteProgram(p));
    // No loseContext(): the canvas may be mounted again (React's strict mode does), and a lost context stays lost.
  }
}
