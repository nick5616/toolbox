/**
 * meshDraw (SPEC §5.3): draws the face mesh in image space with per-vertex canonical UVs, so a pass finds, for each
 * pixel, which face it is on and where on the canonical face it sits (to sample the region atlas and paint designs).
 *
 * Two targets, both the size of the pass output (RGBA16F, or RGBA8 where float targets don't exist):
 *   uv:   r, g = canonical UV (v up), b = face number + 1, a = 1 inside the mesh (0 elsewhere)
 *   open: r = the mouth opening (the inner lips' polygon), g = the eye openings, 0 elsewhere
 * The openings are their own polygons from the landmarks (not the mesh), so their inner edges are crisp and the
 * mouth and the eyeballs can be left alone.
 */
import { Program, Target } from "../../viz/gl/core";
import { decodeF32 } from "../payload";
import type { PassFace } from "../types";
import { CANONICAL_UVS, MESH_VERTICES, TRIANGLES } from "./mesh";
import { EYE_LEFT, EYE_RIGHT, LIPS_INNER } from "./regions";

const VS = `#version 300 es
in vec2 a_p; in vec2 a_uv;
out vec2 v_uv;
void main() { v_uv = a_uv; gl_Position = vec4(a_p.x * 2.0 - 1.0, 1.0 - a_p.y * 2.0, 0.0, 1.0); }`;
const FS_UV = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o; uniform float u_face;
void main() { o = vec4(v_uv, u_face, 1.0); }`;
const FS_FLAT = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o;
void main() { o = vec4(1.0); }`;

export interface MeshTargets {
  uv: Target;
  open: Target;
}

export class MeshDrawer {
  private readonly uvProg: Program;
  private readonly flatProg: Program;
  private readonly vao: WebGLVertexArrayObject;
  private readonly posBuf: WebGLBuffer;
  private readonly uvBuf: WebGLBuffer;
  private readonly idxBuf: WebGLBuffer;
  private readonly fanVao: WebGLVertexArrayObject;
  private readonly fanBuf: WebGLBuffer;
  private readonly fanUv: WebGLBuffer;

  constructor(private readonly gl: WebGL2RenderingContext) {
    const attribs = { a_p: 0, a_uv: 1 };
    this.uvProg = new Program(gl, VS, FS_UV, attribs);
    this.flatProg = new Program(gl, VS, FS_FLAT, attribs);
    this.vao = gl.createVertexArray() as WebGLVertexArrayObject;
    this.posBuf = gl.createBuffer() as WebGLBuffer;
    this.uvBuf = gl.createBuffer() as WebGLBuffer;
    this.idxBuf = gl.createBuffer() as WebGLBuffer;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, MESH_VERTICES * 8, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(CANONICAL_UVS), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint16Array.from(TRIANGLES), gl.STATIC_DRAW);
    // A second VAO for the opening fans (positions only; uv is a zero buffer).
    this.fanVao = gl.createVertexArray() as WebGLVertexArrayObject;
    this.fanBuf = gl.createBuffer() as WebGLBuffer;
    this.fanUv = gl.createBuffer() as WebGLBuffer;
    gl.bindVertexArray(this.fanVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fanBuf);
    gl.bufferData(gl.ARRAY_BUFFER, 64 * 8, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fanUv);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(64 * 2), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  /** Draws every face (largest last so it wins an overlap) into `t`. */
  draw(faces: readonly PassFace[], t: MeshTargets): void {
    const gl = this.gl;
    const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), cull = gl.isEnabled(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    // uv target
    t.uv.clear(0, 0, 0, 0);
    this.uvProg.use();
    gl.bindVertexArray(this.vao);
    const all = faces.map((f, i) => ({ f, i, pts: decodeF32(f.pts) }));
    for (let k = all.length - 1; k >= 0; k--) {
      const { i, pts } = all[k] as (typeof all)[number];
      const pos = new Float32Array(MESH_VERTICES * 2);
      for (let v = 0; v < MESH_VERTICES * 2; v++) pos[v] = pts[v] as number;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
      this.uvProg.f1("u_face", i + 1);
      gl.drawElements(gl.TRIANGLES, TRIANGLES.length, gl.UNSIGNED_SHORT, 0);
    }
    // opening target
    t.open.clear(0, 0, 0, 1);
    this.flatProg.use();
    gl.bindVertexArray(this.fanVao);
    for (const { pts } of all) {
      gl.colorMask(true, false, false, true);
      this.fan(pts, LIPS_INNER);
      gl.colorMask(false, true, false, true);
      this.fan(pts, EYE_RIGHT);
      this.fan(pts, EYE_LEFT);
    }
    gl.colorMask(true, true, true, true);
    gl.bindVertexArray(null);
    if (blend) gl.enable(gl.BLEND);
    if (depth) gl.enable(gl.DEPTH_TEST);
    if (cull) gl.enable(gl.CULL_FACE);
  }

  /** A triangle fan around the centroid of the loop `ids` (a convex-ish opening). */
  private fan(pts: Float32Array, ids: readonly number[]): void {
    const gl = this.gl;
    const n = ids.length;
    const data = new Float32Array((n + 2) * 2);
    let cx = 0, cy = 0;
    ids.forEach((id, k) => {
      const x = pts[id * 2] as number, y = pts[id * 2 + 1] as number;
      data[(k + 1) * 2] = x;
      data[(k + 1) * 2 + 1] = y;
      cx += x;
      cy += y;
    });
    data[0] = cx / n;
    data[1] = cy / n;
    data[(n + 1) * 2] = data[2] as number;
    data[(n + 1) * 2 + 1] = data[3] as number;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fanBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, n + 2);
  }

  dispose(): void {
    const gl = this.gl;
    this.uvProg.dispose();
    this.flatProg.dispose();
    gl.deleteVertexArray(this.vao);
    gl.deleteVertexArray(this.fanVao);
    for (const b of [this.posBuf, this.uvBuf, this.idxBuf, this.fanBuf, this.fanUv]) gl.deleteBuffer(b);
  }
}
