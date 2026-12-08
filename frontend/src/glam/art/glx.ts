/**
 * WebGL plumbing shared by the glam passes that draw sprites and particles (glamstickers, glamfx, glamframe): a
 * canvas → premultiplied texture upload, and `InstancedQuads`, instanced rotated quads with a caller-supplied
 * fragment function. Not covered by vitest (no WebGL there); checked in the app.
 */
import { Program } from "../../viz/gl/core";
import { GLSL_COMMON } from "../../viz/gl/glsl";

/** Uploads a canvas as a premultiplied RGBA8 texture (row 0 at the top), optionally mipmapped. */
export function uploadCanvas(gl: WebGL2RenderingContext, canvas: TexImageSource, mips: boolean): WebGLTexture {
  const t = gl.createTexture() as WebGLTexture;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  if (mips) gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

/** sRGB (0..1) to linear, for CPU-side colours. */
export function srgbLin(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** GLSL: the sRGB → linear conversion of a straight (un-premultiplied) colour. */
export const GLSL_SRGB = `
vec3 srgb2lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
`;

const FLOATS = 16;

const VS = `#version 300 es
in vec2 a_corner;
in vec4 a_c;
in vec4 a_col;
in vec4 a_ex;
in vec4 a_uv;
uniform vec2 u_res;
uniform float u_pad;
out vec2 v_p;
out vec2 v_q;
out vec2 v_half;
out vec4 v_col;
out vec4 v_ex;
out vec4 v_uv;
out vec2 v_cuv;
void main() {
  vec2 half_ = a_c.zw * u_pad;
  float c = cos(a_ex.x), s = sin(a_ex.x);
  vec2 local = a_corner * half_;
  vec2 world = a_c.xy + vec2(c * local.x - s * local.y, s * local.x + c * local.y);
  v_p = a_corner * u_pad;
  v_q = a_corner;
  v_half = a_c.zw;
  v_col = a_col;
  v_ex = a_ex;
  v_uv = a_uv;
  v_cuv = vec2(a_c.x / u_res.x, 1.0 - a_c.y / u_res.y);
  vec2 clip = world / u_res * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

/**
 * Instanced quads. Per instance: `c` = centre x, y and half width, half height in pixels (y down); `col` = rgba
 * (the caller decides what it means); `ex` = rotation (radians) then three free floats; `uv` = four free floats
 * (atlas rectangle). The fragment `body` defines `vec4 shade()` (premultiplied out) and may read the varyings
 * v_p (−pad..pad across the quad), v_q (−1..1), v_half (half size in px), v_col, v_ex, v_uv and v_cuv (the
 * centre as a v-up uv), plus `u_res`.
 */
export class InstancedQuads {
  readonly program: Program;
  private readonly vao: WebGLVertexArrayObject;
  private readonly corner: WebGLBuffer;
  private readonly inst: WebGLBuffer;
  private data: Float32Array;
  private n = 0;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    body: string,
    private readonly pad = 1,
    capacity = 512,
  ) {
    const fs = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_p; in vec2 v_q; in vec2 v_half; in vec4 v_col; in vec4 v_ex; in vec4 v_uv; in vec2 v_cuv;
out vec4 o;
uniform vec2 u_res;
${GLSL_COMMON}
${GLSL_SRGB}
${body}
void main() { o = shade(); }`;
    this.program = new Program(gl, VS, fs, { a_corner: 0, a_c: 1, a_col: 2, a_ex: 3, a_uv: 4 });
    this.data = new Float32Array(capacity * FLOATS);
    this.vao = gl.createVertexArray() as WebGLVertexArrayObject;
    this.corner = gl.createBuffer() as WebGLBuffer;
    this.inst = gl.createBuffer() as WebGLBuffer;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(1 + i);
      gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, FLOATS * 4, i * 16);
      gl.vertexAttribDivisor(1 + i, 1);
    }
    gl.bindVertexArray(null);
  }

  begin(): void {
    this.n = 0;
  }

  get count(): number {
    return this.n;
  }

  push(cx: number, cy: number, hw: number, hh: number, r: number, g: number, b: number, a: number, rot: number, e1 = 0, e2 = 0, e3 = 0, u0 = 0, v0 = 0, u1 = 0, v1 = 0): void {
    if ((this.n + 1) * FLOATS > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    const d = this.data, o = this.n * FLOATS;
    d[o] = cx; d[o + 1] = cy; d[o + 2] = hw; d[o + 3] = hh;
    d[o + 4] = r; d[o + 5] = g; d[o + 6] = b; d[o + 7] = a;
    d[o + 8] = rot; d[o + 9] = e1; d[o + 10] = e2; d[o + 11] = e3;
    d[o + 12] = u0; d[o + 13] = v0; d[o + 14] = u1; d[o + 15] = v1;
    this.n++;
  }

  /** Draws the pushed quads over the bound target (w × h pixels) with premultiplied "over" blending. */
  draw(w: number, h: number, setUniforms?: (p: Program) => void): void {
    if (this.n === 0) return;
    const gl = this.gl;
    this.program.use().f2("u_res", w, h).f1("u_pad", this.pad);
    setUniforms?.(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.n * FLOATS), gl.DYNAMIC_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  dispose(): void {
    this.program.dispose();
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteBuffer(this.corner);
    this.gl.deleteBuffer(this.inst);
  }
}
