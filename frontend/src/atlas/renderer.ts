/**
 * Atlas's WebGL2 renderer: the whole constellation in three draw calls.
 *
 * - **Lines** (edges), additive: faint at rest, Signal where they touch the
 *   selection.
 * - **Flow**: the traced path between two nodes, as comet dashes (the Flow
 *   light, §B1.3).
 * - **Points** (nodes): kind colour, brightness = recency, the selected node
 *   and its neighbours lit Signal, running work Ember with a slow breath.
 *
 * It animates only while something means something (running work, a traced
 * path) and only while `active` (the window is visible); otherwise it draws
 * once per change. No React; the tool drives it.
 */
import { type Camera, MAX_ZOOM, MIN_ZOOM, boundsOf, easeCamera, fitBounds, screenToWorld, worldToScreen } from "./camera";
import { FORGE_DARK, type Palette } from "./color";
import type { AtlasModel } from "./model";
import { SpatialGrid } from "./spatial";

export type LightLevel = "off" | "calm" | "lively";

const LIGHT_AMOUNT: Record<LightLevel, number> = { off: 0, calm: 0.6, lively: 1 };

/** Base point diameter (CSS px at zoom 1) per node kind. */
const KIND_SIZE = [5, 8, 3, 9, 6, 3.5];

const POINT_VS = `#version 300 es
precision highp float;
in vec2 a_pos;
in vec4 a_meta;   // kind, recency, size, seed
in vec4 a_state;  // running, selected, neighbour, mark
uniform vec2 u_res;
uniform vec2 u_center;
uniform float u_zoom;
uniform float u_dpr;
uniform float u_time;
uniform float u_light;
uniform float u_dim;
uniform vec3 u_kind[6];
uniform vec3 u_ember;
uniform vec3 u_signal;
out vec3 v_col;
out float v_bright;
out float v_halo;
out float v_ring;
void main() {
  vec2 p = (a_pos - u_center) * u_zoom;
  gl_Position = vec4(p.x / (u_res.x * 0.5), -p.y / (u_res.y * 0.5), 0.0, 1.0);
  int kind = int(a_meta.x + 0.5);
  vec3 col = u_kind[kind];
  float rec = a_meta.y;
  float run = a_state.x, sel = a_state.y, nb = a_state.z, mark = a_state.w;
  float lit = max(max(sel, nb), mark);
  float bright = mix(0.28, 1.0, rec);
  float halo = 0.18 * rec;
  float scale = clamp(pow(u_zoom, 0.4), 0.55, 3.0);
  float size = a_meta.z * scale;
  if (nb > 0.5) { col = mix(col, u_signal, 0.55); bright = max(bright, 0.85); halo = 0.45; }
  if (mark > 0.5) { col = mix(col, u_signal, 0.8); bright = 1.0; halo = 0.6; size *= 1.3; }
  if (sel > 0.5) { col = mix(col, u_signal, 0.9); bright = 1.0; halo = 0.8; size *= 1.7; }
  if (run > 0.5) {
    float breath = 0.82 + 0.18 * sin(u_time * 2.6 + a_meta.w * 6.2831);
    col = mix(col, u_ember, 0.85);
    bright = max(bright, 0.9) * mix(1.0, breath, u_light);
    halo = max(halo, 0.7);
    size *= 1.35;
  }
  // With a selection, everything not part of it steps back.
  if (u_dim > 0.5 && lit < 0.5 && run < 0.5) bright *= 0.3;
  v_col = col;
  v_bright = bright;
  v_halo = halo * u_light;
  v_ring = sel;
  gl_PointSize = clamp(size * 2.4 * u_dpr, 2.0, 96.0);
}`;

const POINT_FS = `#version 300 es
precision highp float;
in vec3 v_col;
in float v_bright;
in float v_halo;
in float v_ring;
out vec4 o;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = smoothstep(0.43, 0.36, d);
  float halo = pow(max(0.0, 1.0 - d), 2.6) * v_halo;
  float ring = v_ring * smoothstep(0.08, 0.0, abs(d - 0.7));
  float a = (core + halo + ring * 0.8) * v_bright;
  o = vec4(v_col * a, min(a, 1.0));
}`;

const LINE_VS = `#version 300 es
precision highp float;
in vec2 a_pos;
in vec2 a_attr; // lit, recency
uniform vec2 u_res;
uniform vec2 u_center;
uniform float u_zoom;
uniform float u_alpha;
uniform float u_dim;
uniform vec3 u_edge;
uniform vec3 u_signal;
out vec4 v_col;
void main() {
  vec2 p = (a_pos - u_center) * u_zoom;
  gl_Position = vec4(p.x / (u_res.x * 0.5), -p.y / (u_res.y * 0.5), 0.0, 1.0);
  float lit = a_attr.x;
  float a = u_alpha * mix(0.35, 1.0, a_attr.y);
  if (u_dim > 0.5) a *= mix(0.25, 1.0, lit);
  vec3 col = mix(u_edge, u_signal, lit);
  a = mix(a, 0.8, lit);
  v_col = vec4(col * a, a);
}`;

const LINE_FS = `#version 300 es
precision highp float;
in vec4 v_col;
out vec4 o;
void main() { o = v_col; }`;

const FLOW_VS = `#version 300 es
precision highp float;
in vec2 a_p0;
in vec2 a_p1;
in vec2 a_corner; // t along the segment, side
in vec2 a_cum;    // path length before the segment, segment length (world units)
uniform vec2 u_res;
uniform vec2 u_center;
uniform float u_zoom;
uniform float u_width;
out float v_s;
out float v_side;
void main() {
  vec2 p0 = (a_p0 - u_center) * u_zoom;
  vec2 p1 = (a_p1 - u_center) * u_zoom;
  vec2 dir = p1 - p0;
  float len = max(length(dir), 0.0001);
  dir /= len;
  vec2 n = vec2(-dir.y, dir.x);
  vec2 p = mix(p0, p1, a_corner.x) + n * a_corner.y * u_width;
  gl_Position = vec4(p.x / (u_res.x * 0.5), -p.y / (u_res.y * 0.5), 0.0, 1.0);
  v_s = (a_cum.x + a_corner.x * a_cum.y) * u_zoom; // CSS px along the path
  v_side = a_corner.y;
}`;

const FLOW_FS = `#version 300 es
precision highp float;
in float v_s;
in float v_side;
uniform float u_time;
uniform vec3 u_signal;
uniform float u_light;
out vec4 o;
void main() {
  float edge = smoothstep(1.0, 0.35, abs(v_side));
  float u = fract(v_s / 64.0 - u_time * 0.9 * step(0.01, u_light));
  float comet = pow(1.0 - u, 3.0);
  float a = edge * (0.35 + 0.9 * comet);
  o = vec4(u_signal * a, min(a, 1.0));
}`;

interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

function compile(gl: WebGL2RenderingContext, vs: string, fs: string, uniforms: string[]): Prog {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) throw new Error("Atlas: can't create a shader");
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (gl.getShaderParameter(s, gl.COMPILE_STATUS) === false) throw new Error(`Atlas shader: ${gl.getShaderInfoLog(s) ?? "failed"}`);
    return s;
  };
  const p = gl.createProgram();
  if (!p) throw new Error("Atlas: can't create a program");
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (gl.getProgramParameter(p, gl.LINK_STATUS) === false) throw new Error(`Atlas program: ${gl.getProgramInfoLog(p) ?? "failed"}`);
  const u: Prog["u"] = {};
  for (const name of uniforms) u[name] = gl.getUniformLocation(p, name);
  return { p, u };
}

export interface RendererStats {
  frames: number;
  /** Frame times of the last 120 frames (ms of CPU time in draw). */
  lastMs: number;
}

/** What the tool can ask the renderer about. */
export class AtlasRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly canvas: HTMLCanvasElement;
  private palette: Palette;
  private pts!: Prog;
  private lns!: Prog;
  private flw!: Prog;
  private vaoPoints: WebGLVertexArrayObject | null = null;
  private vaoLines: WebGLVertexArrayObject | null = null;
  private vaoFlow: WebGLVertexArrayObject | null = null;
  private bufPos: WebGLBuffer | null = null;
  private bufMeta: WebGLBuffer | null = null;
  private bufState: WebGLBuffer | null = null;
  private bufLinePos: WebGLBuffer | null = null;
  private bufLineAttr: WebGLBuffer | null = null;
  private bufFlow: WebGLBuffer | null = null;

  private model: AtlasModel | null = null;
  private pos = new Float32Array(0);
  private state = new Float32Array(0);
  private lineAttr = new Float32Array(0);
  private linePos = new Float32Array(0);
  private flowVerts = 0;
  private grid: SpatialGrid | null = null;

  private cam: Camera = { cx: 0, cy: 0, zoom: 1 };
  private target: Camera | null = null;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private level: LightLevel = "lively";
  private motion = true;
  private active = true;
  private selected = -1;
  private marks = new Set<number>();
  private pathNodes: number[] = [];
  private hasRunning = false;
  private dirty = true;
  private raf = 0;
  private t0 = 0;
  private disposed = false;
  readonly stats: RendererStats = { frames: 0, lastMs: 0 };
  /** Called after each drawn frame (the tool moves its labels). */
  onFrame: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement, palette: Palette = FORGE_DARK, gl?: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.palette = palette;
    const ctx = gl ?? canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!ctx) throw new Error("WebGL2 isn't available");
    this.gl = ctx;
    this.initGL();
  }

  private initGL(): void {
    const gl = this.gl;
    this.pts = compile(gl, POINT_VS, POINT_FS, ["u_res", "u_center", "u_zoom", "u_dpr", "u_time", "u_light", "u_dim", "u_kind", "u_ember", "u_signal"]);
    this.lns = compile(gl, LINE_VS, LINE_FS, ["u_res", "u_center", "u_zoom", "u_alpha", "u_dim", "u_edge", "u_signal"]);
    this.flw = compile(gl, FLOW_VS, FLOW_FS, ["u_res", "u_center", "u_zoom", "u_width", "u_time", "u_signal", "u_light"]);
    this.bufPos = gl.createBuffer();
    this.bufMeta = gl.createBuffer();
    this.bufState = gl.createBuffer();
    this.bufLinePos = gl.createBuffer();
    this.bufLineAttr = gl.createBuffer();
    this.bufFlow = gl.createBuffer();

    this.vaoPoints = gl.createVertexArray();
    gl.bindVertexArray(this.vaoPoints);
    this.attrib(this.pts.p, "a_pos", this.bufPos, 2, 0, 0);
    this.attrib(this.pts.p, "a_meta", this.bufMeta, 4, 0, 0);
    this.attrib(this.pts.p, "a_state", this.bufState, 4, 0, 0);

    this.vaoLines = gl.createVertexArray();
    gl.bindVertexArray(this.vaoLines);
    this.attrib(this.lns.p, "a_pos", this.bufLinePos, 2, 0, 0);
    this.attrib(this.lns.p, "a_attr", this.bufLineAttr, 2, 0, 0);

    this.vaoFlow = gl.createVertexArray();
    gl.bindVertexArray(this.vaoFlow);
    const stride = 10 * 4;
    this.attrib(this.flw.p, "a_p0", this.bufFlow, 2, stride, 0);
    this.attrib(this.flw.p, "a_p1", this.bufFlow, 2, stride, 8);
    this.attrib(this.flw.p, "a_corner", this.bufFlow, 2, stride, 16);
    this.attrib(this.flw.p, "a_cum", this.bufFlow, 2, stride, 24);
    gl.bindVertexArray(null);
  }

  private attrib(prog: WebGLProgram, name: string, buf: WebGLBuffer | null, size: number, stride: number, offset: number): void {
    const gl = this.gl;
    const loc = gl.getAttribLocation(prog, name);
    if (loc < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
  }

  // ----- data -----

  /** A new graph with its starting positions. Resets selection, marks and path. */
  setModel(m: AtlasModel, pos: Float32Array): void {
    const gl = this.gl;
    this.model = m;
    this.pos = pos.slice();
    this.selected = -1;
    this.marks.clear();
    this.pathNodes = [];
    this.flowVerts = 0;
    this.hasRunning = false;
    const meta = new Float32Array(m.n * 4);
    for (let i = 0; i < m.n; i++) {
      const k = m.kind[i]!;
      const base = KIND_SIZE[k] ?? 3;
      meta[i * 4] = k;
      meta[i * 4 + 1] = m.recency[i]!;
      meta[i * 4 + 2] = k === 2 || k === 5 ? base + Math.min(3, Math.log2(1 + m.deg[i]!) * 0.5) : base + Math.min(2.5, Math.log2(1 + m.deg[i]!) * 0.25);
      meta[i * 4 + 3] = ((i * 2654435761) >>> 0) / 4294967296;
      if (m.running[i]) this.hasRunning = true;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufMeta);
    gl.bufferData(gl.ARRAY_BUFFER, meta, gl.STATIC_DRAW);
    this.state = new Float32Array(m.n * 4);
    this.lineAttr = new Float32Array(m.edgeCount * 4);
    this.linePos = new Float32Array(m.edgeCount * 4);
    this.refreshState();
    this.uploadPositions();
    this.dirty = true;
    this.kick();
  }

  /** New positions (layout progress). */
  setPositions(pos: Float32Array): void {
    if (!this.model || pos.length !== this.model.n * 2) return;
    this.pos = pos.slice();
    this.uploadPositions();
    if (this.pathNodes.length > 1) this.buildFlow();
    this.dirty = true;
    this.kick();
  }

  private uploadPositions(): void {
    const gl = this.gl;
    const m = this.model;
    if (!m) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos);
    gl.bufferData(gl.ARRAY_BUFFER, this.pos, gl.DYNAMIC_DRAW);
    const lp = this.linePos;
    for (let e = 0; e < m.edgeCount; e++) {
      const a = m.edges[e * 2]!;
      const b = m.edges[e * 2 + 1]!;
      lp[e * 4] = this.pos[a * 2]!;
      lp[e * 4 + 1] = this.pos[a * 2 + 1]!;
      lp[e * 4 + 2] = this.pos[b * 2]!;
      lp[e * 4 + 3] = this.pos[b * 2 + 1]!;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufLinePos);
    gl.bufferData(gl.ARRAY_BUFFER, lp, gl.DYNAMIC_DRAW);
    this.grid = null; // rebuilt lazily for picking
  }

  /** Recomputes which nodes and edges are lit and uploads the flags. */
  private refreshState(): void {
    const m = this.model;
    if (!m) return;
    const gl = this.gl;
    const st = this.state;
    st.fill(0);
    const onPath = new Set(this.pathNodes);
    const nb = new Uint8Array(m.n);
    if (this.selected >= 0) {
      for (let k = m.adjStart[this.selected]!; k < m.adjStart[this.selected + 1]!; k++) nb[m.adj[k]!] = 1;
    }
    for (let i = 0; i < m.n; i++) {
      st[i * 4] = m.running[i]!;
      st[i * 4 + 1] = i === this.selected ? 1 : 0;
      st[i * 4 + 2] = nb[i]!;
      st[i * 4 + 3] = this.marks.has(i) || onPath.has(i) ? 1 : 0;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufState);
    gl.bufferData(gl.ARRAY_BUFFER, st, gl.DYNAMIC_DRAW);
    const la = this.lineAttr;
    const pathEdge = new Set<number>();
    for (let i = 0; i + 1 < this.pathNodes.length; i++) pathEdge.add(this.pathNodes[i]! * m.n + this.pathNodes[i + 1]!), pathEdge.add(this.pathNodes[i + 1]! * m.n + this.pathNodes[i]!);
    for (let e = 0; e < m.edgeCount; e++) {
      const a = m.edges[e * 2]!;
      const b = m.edges[e * 2 + 1]!;
      const lit = a === this.selected || b === this.selected || pathEdge.has(a * m.n + b) ? 1 : 0;
      const rec = Math.min(m.recency[a]!, m.recency[b]!);
      la[e * 4] = lit;
      la[e * 4 + 1] = rec;
      la[e * 4 + 2] = lit;
      la[e * 4 + 3] = rec;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufLineAttr);
    gl.bufferData(gl.ARRAY_BUFFER, la, gl.DYNAMIC_DRAW);
  }

  // ----- state -----

  setPalette(p: Palette): void {
    this.palette = p;
    this.dirty = true;
    this.kick();
  }

  setLight(level: LightLevel): void {
    this.level = level;
    this.dirty = true;
    this.kick();
  }

  /** Reduced motion keeps the light and stops the movement. */
  setMotion(on: boolean): void {
    this.motion = on;
    this.dirty = true;
    this.kick();
  }

  /** False while the window isn't visible: no frames are drawn. */
  setActive(on: boolean): void {
    this.active = on;
    if (on) {
      this.dirty = true;
      this.kick();
    } else if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  get isActive(): boolean {
    return this.active;
  }

  select(i: number): void {
    this.selected = i;
    this.refreshState();
    this.dirty = true;
    this.kick();
  }

  get selection(): number {
    return this.selected;
  }

  /** Marks which nodes are working right now (Ember). Everything else is idle. */
  setRunning(nodes: ArrayLike<number>): void {
    const m = this.model;
    if (!m) return;
    m.running.fill(0);
    for (let k = 0; k < nodes.length; k++) {
      const i = nodes[k]!;
      if (i >= 0 && i < m.n) m.running[i] = 1;
    }
    this.hasRunning = nodes.length > 0;
    this.refreshState();
    this.dirty = true;
    this.kick();
  }

  /** Lights these nodes (search matches). */
  setMarks(nodes: number[]): void {
    this.marks = new Set(nodes);
    this.refreshState();
    this.dirty = true;
    this.kick();
  }

  /** Traces a path as Flow (and lights its nodes). */
  setPath(nodes: number[]): void {
    this.pathNodes = nodes.slice();
    this.refreshState();
    this.buildFlow();
    this.dirty = true;
    this.kick();
  }

  private buildFlow(): void {
    const gl = this.gl;
    const nodes = this.pathNodes;
    if (nodes.length < 2) {
      this.flowVerts = 0;
      return;
    }
    const segs = nodes.length - 1;
    const data = new Float32Array(segs * 6 * 10);
    let cum = 0;
    let o = 0;
    const corners = [
      [0, -1],
      [1, -1],
      [1, 1],
      [0, -1],
      [1, 1],
      [0, 1],
    ];
    for (let s = 0; s < segs; s++) {
      const a = nodes[s]!;
      const b = nodes[s + 1]!;
      const x0 = this.pos[a * 2]!;
      const y0 = this.pos[a * 2 + 1]!;
      const x1 = this.pos[b * 2]!;
      const y1 = this.pos[b * 2 + 1]!;
      const len = Math.hypot(x1 - x0, y1 - y0);
      for (const [t, side] of corners) {
        data[o++] = x0;
        data[o++] = y0;
        data[o++] = x1;
        data[o++] = y1;
        data[o++] = t!;
        data[o++] = side!;
        data[o++] = cum;
        data[o++] = len;
        data[o++] = 0;
        data[o++] = 0;
      }
      cum += len;
    }
    this.flowVerts = segs * 6;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufFlow);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  }

  // ----- camera -----

  get camera(): Camera {
    return { ...this.cam };
  }

  get size(): { w: number; h: number } {
    return { w: this.w, h: this.h };
  }

  setCamera(c: Camera): void {
    this.cam = { cx: c.cx, cy: c.cy, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom)) };
    this.target = null;
    this.dirty = true;
    this.kick();
  }

  /** Eases to a camera over a few frames (a jump with reduced motion). */
  flyTo(c: Camera): void {
    if (!this.motion || this.level === "off") return this.setCamera(c);
    this.target = { cx: c.cx, cy: c.cy, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom)) };
    this.dirty = true;
    this.kick();
  }

  /** The camera that frames these nodes (all when omitted). */
  framing(nodes?: ArrayLike<number>): Camera {
    return fitBounds(boundsOf(this.pos, nodes), this.w, this.h, 56, nodes && nodes.length <= 3 ? 1.6 : 2.5);
  }

  resize(w: number, h: number, dpr: number): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.dpr = Math.max(1, dpr);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.dirty = true;
    this.kick();
  }

  /** Screen position (CSS px, relative to the canvas) of a node. */
  project(i: number): [number, number] {
    return worldToScreen(this.cam, this.w, this.h, this.pos[i * 2]!, this.pos[i * 2 + 1]!);
  }

  /** The node under a screen point, or -1. */
  pick(sx: number, sy: number, radiusPx = 11): number {
    const m = this.model;
    if (!m || m.n === 0) return -1;
    this.grid ??= new SpatialGrid(this.pos, 24);
    const [wx, wy] = screenToWorld(this.cam, this.w, this.h, sx, sy);
    const r = radiusPx / this.cam.zoom;
    return this.grid.nearest(wx, wy, r, (i) => Math.min(1, (m.deg[i]! + (m.kind[i]! === 3 ? 6 : 0)) / 12));
  }

  // ----- drawing -----

  /** Asks for a frame (idempotent). */
  private kick(): void {
    if (this.disposed || !this.active || this.raf) return;
    this.raf = requestAnimationFrame(this.frame);
  }

  private animating(): boolean {
    if (!this.motion || this.level === "off") return false;
    return this.hasRunning || this.flowVerts > 0 || this.target !== null;
  }

  private frame = (now: number): void => {
    this.raf = 0;
    if (this.disposed || !this.active) return;
    if (this.target) this.cam = easeCamera(this.cam, this.target, 0.2);
    if (this.target && this.cam === this.target) this.target = null;
    if (this.dirty || this.animating()) {
      const t = performance.now();
      this.draw(now);
      this.stats.lastMs = performance.now() - t;
      this.stats.frames++;
      this.dirty = false;
      this.onFrame?.();
    }
    if (this.animating()) this.kick();
  };

  /** Draws one frame now (tests and the frame loop). */
  draw(nowMs: number): void {
    const gl = this.gl;
    const m = this.model;
    const pal = this.palette;
    if (this.t0 === 0) this.t0 = nowMs;
    const time = this.motion && this.level !== "off" ? (nowMs - this.t0) / 1000 : 0;
    const light = LIGHT_AMOUNT[this.level];
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(pal.background[0], pal.background[1], pal.background[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!m || m.n === 0) return;
    gl.enable(gl.BLEND);
    if (pal.additive) gl.blendFunc(gl.ONE, gl.ONE);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const dim = this.selected >= 0 || this.marks.size > 0 ? 1 : 0;

    // Edges.
    if (m.edgeCount > 0) {
      const base = Math.min(0.4, Math.max(0.05, 0.6 / Math.sqrt(m.edgeCount / 800 + 1)));
      const zoomBoost = Math.min(1.7, Math.max(0.7, Math.pow(this.cam.zoom, 0.3)));
      gl.useProgram(this.lns.p);
      gl.uniform2f(this.lns.u.u_res!, this.w, this.h);
      gl.uniform2f(this.lns.u.u_center!, this.cam.cx, this.cam.cy);
      gl.uniform1f(this.lns.u.u_zoom!, this.cam.zoom);
      gl.uniform1f(this.lns.u.u_alpha!, base * zoomBoost * (pal.additive ? 1 : 1.6));
      gl.uniform1f(this.lns.u.u_dim!, dim);
      gl.uniform3fv(this.lns.u.u_edge!, pal.edge);
      gl.uniform3fv(this.lns.u.u_signal!, pal.signal);
      gl.bindVertexArray(this.vaoLines);
      gl.drawArrays(gl.LINES, 0, m.edgeCount * 2);
    }

    // The traced path.
    if (this.flowVerts > 0) {
      gl.useProgram(this.flw.p);
      gl.uniform2f(this.flw.u.u_res!, this.w, this.h);
      gl.uniform2f(this.flw.u.u_center!, this.cam.cx, this.cam.cy);
      gl.uniform1f(this.flw.u.u_zoom!, this.cam.zoom);
      gl.uniform1f(this.flw.u.u_width!, 2.2);
      gl.uniform1f(this.flw.u.u_time!, time);
      gl.uniform3fv(this.flw.u.u_signal!, pal.signal);
      gl.uniform1f(this.flw.u.u_light!, light);
      gl.bindVertexArray(this.vaoFlow);
      gl.drawArrays(gl.TRIANGLES, 0, this.flowVerts);
    }

    // Nodes.
    gl.useProgram(this.pts.p);
    gl.uniform2f(this.pts.u.u_res!, this.w, this.h);
    gl.uniform2f(this.pts.u.u_center!, this.cam.cx, this.cam.cy);
    gl.uniform1f(this.pts.u.u_zoom!, this.cam.zoom);
    gl.uniform1f(this.pts.u.u_dpr!, this.dpr);
    gl.uniform1f(this.pts.u.u_time!, time);
    gl.uniform1f(this.pts.u.u_light!, light);
    gl.uniform1f(this.pts.u.u_dim!, dim);
    gl.uniform3fv(this.pts.u.u_kind!, new Float32Array(pal.kinds.flat()));
    gl.uniform3fv(this.pts.u.u_ember!, pal.ember);
    gl.uniform3fv(this.pts.u.u_signal!, pal.signal);
    gl.bindVertexArray(this.vaoPoints);
    gl.drawArrays(gl.POINTS, 0, m.n);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    const gl = this.gl;
    for (const b of [this.bufPos, this.bufMeta, this.bufState, this.bufLinePos, this.bufLineAttr, this.bufFlow]) gl.deleteBuffer(b);
    for (const v of [this.vaoPoints, this.vaoLines, this.vaoFlow]) gl.deleteVertexArray(v);
    for (const p of [this.pts, this.lns, this.flw]) gl.deleteProgram(p.p);
  }
}
