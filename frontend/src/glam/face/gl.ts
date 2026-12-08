/**
 * GL resources the glam passes share (Phase 25): per WebGL context, the face features texture (features.ts), the
 * face points texture, the mesh/opening targets (meshDraw.ts) and the region atlases (regionAtlas.ts). All are cached
 * by the faces' point strings, so the passes after glamshape (which share one set of warped points) draw the mesh once.
 *
 * Passes call `GlamGL.of(gl).bind(program, firstUnit, input)` and declare GLSL_FACE (+ GLSL_ATLAS when `atlas`).
 */
import { Target, type Program } from "../../viz/gl/core";
import { decodeF32 } from "../payload";
import type { PassFace } from "../types";
import { buildFeatures, FEAT_W, MAX_FACES } from "./features";
import { MeshDrawer, type MeshTargets } from "./meshDraw";
import { ATLAS_SIZE, rasteriseRegionAtlas } from "./regionAtlas";

export interface FaceInput {
  faces: readonly PassFace[];
  /** Photo width / height. */
  aspect: number;
  /** The pass output's size (the mesh targets match it). */
  w: number;
  h: number;
  /** Also bind the three region atlases. */
  atlas?: boolean;
}

/** The faces a pass uses: at most MAX_FACES. */
export const passFaces = (faces: readonly PassFace[]): readonly PassFace[] => (faces.length > MAX_FACES ? faces.slice(0, MAX_FACES) : faces);

const keys = new WeakMap<readonly PassFace[], string>();
/** A key of the faces' geometry (the point strings), cached per array. */
export function facesKey(faces: readonly PassFace[], aspect: number): string {
  let k = keys.get(faces);
  if (k === undefined) {
    k = faces.map((f) => `${f.n}:${f.pts}:${f.box.join(",")}:${f.yaw.toFixed(2)}:${f.roll.toFixed(2)}`).join("|");
    keys.set(faces, k);
  }
  return `${aspect.toFixed(5)}#${k}`;
}

export class GlamGL {
  private static readonly all = new WeakMap<WebGL2RenderingContext, GlamGL>();

  static of(gl: WebGL2RenderingContext): GlamGL {
    let g = GlamGL.all.get(gl);
    if (!g) {
      g = new GlamGL(gl);
      GlamGL.all.set(gl, g);
    }
    return g;
  }

  private drawer: MeshDrawer | null = null;
  private feats: Array<{ key: string; tex: WebGLTexture }> = [];
  private pts: Array<{ key: string; tex: WebGLTexture }> = [];
  private meshes: Array<{ key: string; t: MeshTargets }> = [];
  private atlases: WebGLTexture[] | null = null;

  private constructor(readonly gl: WebGL2RenderingContext) {}

  /** Uploads without disturbing the texture bound to the active unit. */
  private upload(make: () => void, tex: WebGLTexture, filter: number): void {
    const gl = this.gl;
    const prev = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    make();
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, prev);
  }

  private cached<T extends { key: string }>(list: T[], key: string, max: number, drop: (t: T) => void): T | null {
    const i = list.findIndex((e) => e.key === key);
    if (i < 0) return null;
    const [e] = list.splice(i, 1);
    list.push(e as T);
    while (list.length > max) drop(list.shift() as T);
    return e as T;
  }

  /** The features texture (FEAT_W × MAX_FACES RGBA32F; texelFetch only). */
  featuresTexture(faces: readonly PassFace[], aspect: number): WebGLTexture {
    const key = facesKey(faces, aspect);
    const hit = this.cached(this.feats, key, 6, (e) => this.gl.deleteTexture(e.tex));
    if (hit) return hit.tex;
    const gl = this.gl;
    const tex = gl.createTexture() as WebGLTexture;
    const data = buildFeatures(faces, aspect);
    this.upload(() => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, FEAT_W, MAX_FACES, 0, gl.RGBA, gl.FLOAT, data), tex, gl.NEAREST);
    this.feats.push({ key, tex });
    while (this.feats.length > 6) gl.deleteTexture((this.feats.shift() as { tex: WebGLTexture }).tex);
    return tex;
  }

  /** The faces' points: 478 × MAX_FACES RG32F (x, y in 0..1 of the photo, y down). */
  pointsTexture(faces: readonly PassFace[]): WebGLTexture {
    const key = facesKey(faces, 0);
    const hit = this.cached(this.pts, key, 6, (e) => this.gl.deleteTexture(e.tex));
    if (hit) return hit.tex;
    const gl = this.gl;
    const tex = gl.createTexture() as WebGLTexture;
    const data = new Float32Array(478 * 2 * MAX_FACES);
    faces.slice(0, MAX_FACES).forEach((f, i) => data.set(decodeF32(f.pts).subarray(0, 478 * 2), i * 478 * 2));
    this.upload(() => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, 478, MAX_FACES, 0, gl.RG, gl.FLOAT, data), tex, gl.NEAREST);
    this.pts.push({ key, tex });
    while (this.pts.length > 6) gl.deleteTexture((this.pts.shift() as { tex: WebGLTexture }).tex);
    return tex;
  }

  /** The uv and opening targets for these faces at this size (drawn once per distinct faces/size). */
  meshTargets(faces: readonly PassFace[], aspect: number, w: number, h: number): MeshTargets {
    const key = `${facesKey(faces, aspect)}@${w}x${h}`;
    const hit = this.cached(this.meshes, key, 2, (e) => this.disposeMesh(e.t));
    if (hit) return hit.t;
    // Reuse the oldest entry's targets when it has the same size (no re-allocation while scrubbing).
    let t: MeshTargets | null = null;
    if (this.meshes.length >= 2) {
      const old = this.meshes.shift() as { key: string; t: MeshTargets };
      if (old.t.uv.w === w && old.t.uv.h === h) t = old.t;
      else this.disposeMesh(old.t);
    }
    t ??= { uv: new Target(this.gl, w, h, true), open: new Target(this.gl, w, h, false) };
    this.drawer ??= new MeshDrawer(this.gl);
    this.drawer.draw(faces, t);
    this.meshes.push({ key, t });
    return t;
  }

  private disposeMesh(t: MeshTargets): void {
    t.uv.dispose();
    t.open.dispose();
  }

  /** The three region atlases (A, B, C), rasterised on first use. */
  atlasTextures(): WebGLTexture[] {
    if (this.atlases) return this.atlases;
    const gl = this.gl;
    const imgs = rasteriseRegionAtlas(ATLAS_SIZE);
    this.atlases = imgs.map((img) => {
      const tex = gl.createTexture() as WebGLTexture;
      this.upload(() => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, ATLAS_SIZE, ATLAS_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, img), tex, gl.LINEAR);
      return tex;
    });
    return this.atlases;
  }

  /**
   * Builds everything `bind` will look up. Call it BEFORE `output.bind()` / `program.use()`: drawing the mesh changes
   * the framebuffer, the viewport and the current program.
   */
  prepare(input: FaceInput): void {
    const faces = passFaces(input.faces);
    this.featuresTexture(faces, input.aspect);
    this.meshTargets(faces, input.aspect, input.w, input.h);
    if (input.atlas) this.atlasTextures();
  }

  /**
   * Binds the face inputs of a program that declares GLSL_FACE (and GLSL_ATLAS when `atlas`) starting at texture unit
   * `first`; returns the next free unit. Leaves unit 0 active.
   */
  bind(p: Program, first: number, input: FaceInput): number {
    const gl = this.gl;
    const faces = passFaces(input.faces);
    const feat = this.featuresTexture(faces, input.aspect);
    const mesh = this.meshTargets(faces, input.aspect, input.w, input.h);
    p.tex("u_feat", first, feat).tex("u_mesh", first + 1, mesh.uv.tex).tex("u_open", first + 2, mesh.open.tex);
    p.f1("u_aspect", input.aspect).i1("u_nf", faces.length);
    let next = first + 3;
    if (input.atlas) {
      const [a, b, c] = this.atlasTextures() as [WebGLTexture, WebGLTexture, WebGLTexture];
      p.tex("u_atlasA", next, a).tex("u_atlasB", next + 1, b).tex("u_atlasC", next + 2, c);
      next += 3;
    }
    gl.activeTexture(gl.TEXTURE0);
    return next;
  }

  /** Only the features texture (passes that need no mesh): u_feat, u_aspect and u_nf. */
  bindFeatures(p: Program, unit: number, faces: readonly PassFace[], aspect: number): number {
    const fs = passFaces(faces);
    p.tex("u_feat", unit, this.featuresTexture(fs, aspect)).f1("u_aspect", aspect).i1("u_nf", fs.length);
    this.gl.activeTexture(this.gl.TEXTURE0);
    return unit + 1;
  }

  dispose(): void {
    const gl = this.gl;
    for (const e of this.feats) gl.deleteTexture(e.tex);
    for (const e of this.pts) gl.deleteTexture(e.tex);
    for (const e of this.meshes) this.disposeMesh(e.t);
    for (const t of this.atlases ?? []) gl.deleteTexture(t);
    this.drawer?.dispose();
    this.feats = [];
    this.pts = [];
    this.meshes = [];
    this.atlases = null;
    this.drawer = null;
    GlamGL.all.delete(gl);
  }
}
