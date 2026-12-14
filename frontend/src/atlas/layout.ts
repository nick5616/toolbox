/**
 * Force layout for the constellation (SPEC §B2.6: "layout by force simulation
 * in a worker (deterministic seed)", settles < 3 s at 20 000 nodes).
 *
 * Fruchterman–Reingold forces with a Barnes–Hut quadtree for the repulsion
 * (O(n log n) per step), started from a structured placement (components on a
 * spiral, children next to their parent) so ~100 steps are enough. Everything
 * is typed arrays and a seeded PRNG: the same graph and seed always give the
 * same positions. No DOM, so it runs in a Worker, on the main thread or in
 * tests.
 */
import type { AtlasModel, NodeKindName } from "./model";
import { NODE_KINDS } from "./model";

/** The slice of AtlasModel the layout reads (also what the worker receives). */
export interface LayoutGraph {
  n: number;
  edges: Uint32Array;
  edgeCount: number;
  adjStart: Uint32Array;
  adj: Uint32Array;
  deg: Uint32Array;
}

export interface LayoutOptions {
  seed?: number;
  /** Ideal edge length in world units. */
  spacing?: number;
  /** Steps to run; default by size. */
  iterations?: number;
  /** Stop early after this many ms of stepping (0 = no limit). */
  budgetMs?: number;
}

/** mulberry32: a tiny seeded PRNG. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GOLDEN = 2.399963229728653;

export function defaultIterations(n: number): number {
  if (n <= 1500) return 300;
  if (n <= 6000) return 200;
  if (n <= 12000) return 120;
  return 70;
}

/**
 * Structured start: components (largest first) on a golden-angle spiral, each
 * grown breadth-first from its best-connected node, children dropped near
 * their parent.
 */
export function initialPositions(g: LayoutGraph, seed: number, k: number): Float32Array {
  const n = g.n;
  const pos = new Float32Array(n * 2);
  if (n === 0) return pos;
  const rand = rng(seed);
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => g.deg[b]! - g.deg[a]! || a - b);

  const comp = new Int32Array(n).fill(-1);
  const roots: number[] = [];
  const sizes: number[] = [];
  const bfs = new Uint32Array(n);
  const members: Uint32Array[] = [];
  for (let oi = 0; oi < n; oi++) {
    const r = order[oi]!;
    if (comp[r] !== -1) continue;
    const c = roots.length;
    let head = 0;
    let tail = 0;
    bfs[tail++] = r;
    comp[r] = c;
    while (head < tail) {
      const cur = bfs[head++]!;
      for (let e = g.adjStart[cur]!; e < g.adjStart[cur + 1]!; e++) {
        const nb = g.adj[e]!;
        if (comp[nb] === -1) {
          comp[nb] = c;
          bfs[tail++] = nb;
        }
      }
    }
    roots.push(r);
    sizes.push(tail);
    members.push(bfs.slice(0, tail)); // BFS order: parents before children
  }
  const compOrder = roots.map((_, i) => i).sort((a, b) => sizes[b]! - sizes[a]! || a - b);
  let cum = 0;
  let placed = 0;
  const parent = new Int32Array(n).fill(-1);
  for (const c of compOrder) {
    const size = sizes[c]!;
    const area = size * k * k * 1.6;
    const radius = Math.sqrt((cum + area / 2) / Math.PI);
    const ang = placed * GOLDEN;
    const cx = Math.cos(ang) * radius;
    const cy = Math.sin(ang) * radius;
    cum += area;
    placed++;
    const mem = members[c]!;
    const root = mem[0]!;
    pos[root * 2] = cx;
    pos[root * 2 + 1] = cy;
    if (size === 1) continue;
    // Spread children around their parent; the spread grows with the component.
    const spread = k * Math.min(2.2, 0.8 + Math.log10(size));
    for (let mi = 1; mi < mem.length; mi++) {
      const v = mem[mi]!;
      let p = -1;
      for (let e = g.adjStart[v]!; e < g.adjStart[v + 1]!; e++) {
        const nb = g.adj[e]!;
        if (comp[nb] === c && (nb === root || parent[nb] !== -1)) {
          p = nb;
          break;
        }
      }
      parent[v] = p < 0 ? root : p;
      const a = rand() * Math.PI * 2;
      const d = spread * (0.45 + rand() * 0.8);
      pos[v * 2] = pos[parent[v]! * 2]! + Math.cos(a) * d;
      pos[v * 2 + 1] = pos[parent[v]! * 2 + 1]! + Math.sin(a) * d;
    }
  }
  return pos;
}

/** Barnes–Hut quadtree over typed arrays, rebuilt each step. */
class QuadTree {
  cap: number;
  cx: Float32Array; // cell centre
  cy: Float32Array;
  half: Float32Array;
  mass: Float32Array;
  comx: Float32Array; // sum of x, divided on finish
  comy: Float32Array;
  leaf: Int32Array; // point index in a leaf; -1 when empty or internal
  child: Int32Array; // 4 per cell, -1 = none
  count = 0;

  constructor(n: number) {
    this.cap = Math.max(256, n * 4);
    this.cx = new Float32Array(this.cap);
    this.cy = new Float32Array(this.cap);
    this.half = new Float32Array(this.cap);
    this.mass = new Float32Array(this.cap);
    this.comx = new Float32Array(this.cap);
    this.comy = new Float32Array(this.cap);
    this.leaf = new Int32Array(this.cap);
    this.child = new Int32Array(this.cap * 4);
  }

  private alloc(cx: number, cy: number, half: number): number {
    const id = this.count++;
    this.cx[id] = cx;
    this.cy[id] = cy;
    this.half[id] = half;
    this.mass[id] = 0;
    this.comx[id] = 0;
    this.comy[id] = 0;
    this.leaf[id] = -1;
    const b = id * 4;
    this.child[b] = this.child[b + 1] = this.child[b + 2] = this.child[b + 3] = -1;
    return id;
  }

  private quadrant(id: number, x: number, y: number): number {
    return (x >= this.cx[id]! ? 1 : 0) | (y >= this.cy[id]! ? 2 : 0);
  }

  private childOf(id: number, q: number): number {
    let c = this.child[id * 4 + q]!;
    if (c === -1) {
      const h = this.half[id]! / 2;
      c = this.alloc(this.cx[id]! + ((q & 1) !== 0 ? h : -h), this.cy[id]! + ((q & 2) !== 0 ? h : -h), h);
      this.child[id * 4 + q] = c;
    }
    return c;
  }

  build(pos: Float32Array, n: number): void {
    this.count = 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = pos[i * 2]!;
      const y = pos[i * 2 + 1]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const half = Math.max(maxX - minX, maxY - minY, 1) / 2 + 1;
    const root = this.alloc((minX + maxX) / 2, (minY + maxY) / 2, half);
    for (let i = 0; i < n; i++) this.insert(root, i, pos[i * 2]!, pos[i * 2 + 1]!);
    for (let id = 0; id < this.count; id++) {
      const m = this.mass[id]!;
      if (m > 0) {
        this.comx[id] = this.comx[id]! / m;
        this.comy[id] = this.comy[id]! / m;
      }
    }
  }

  private insert(root: number, i: number, x: number, y: number): void {
    let id = root;
    let depth = 0;
    for (;;) {
      this.mass[id]!++;
      this.comx[id] = this.comx[id]! + x;
      this.comy[id] = this.comy[id]! + y;
      const occupant = this.leaf[id]!;
      const hasChildren =
        this.child[id * 4]! !== -1 || this.child[id * 4 + 1]! !== -1 || this.child[id * 4 + 2]! !== -1 || this.child[id * 4 + 3]! !== -1;
      if (!hasChildren && occupant === -1 && this.mass[id] === 1) {
        this.leaf[id] = i;
        return;
      }
      // Coincident points (or a full pool) share one cell's mass.
      if (depth > 28 || this.count + 8 >= this.cap) return;
      if (!hasChildren && occupant !== -1) {
        // Push the old occupant down one level; its mass is already counted here.
        const ox = this.posX[occupant]!;
        const oy = this.posY[occupant]!;
        this.leaf[id] = -1;
        const c = this.childOf(id, this.quadrant(id, ox, oy));
        this.mass[c]!++;
        this.comx[c] = this.comx[c]! + ox;
        this.comy[c] = this.comy[c]! + oy;
        this.leaf[c] = occupant;
      }
      id = this.childOf(id, this.quadrant(id, x, y));
      depth++;
    }
  }

  // positions for pushing occupants down (set by the layout before build).
  posX: Float32Array = new Float32Array(0);
  posY: Float32Array = new Float32Array(0);
}

/** One layout run. Call `slice(ms)` repeatedly (yielding between calls) until it returns true. */
export class ForceLayout {
  readonly pos: Float32Array;
  readonly iterations: number;
  iteration = 0;
  private readonly g: LayoutGraph;
  private readonly k: number;
  private readonly disp: Float32Array;
  private readonly tree: QuadTree;
  private readonly xs: Float32Array;
  private readonly ys: Float32Array;
  private readonly stack = new Int32Array(512);
  private readonly t0: number;
  private readonly invSqrtDeg: Float32Array;
  private elapsed = 0;
  private readonly budget: number;

  constructor(g: LayoutGraph, opts: LayoutOptions = {}) {
    this.g = g;
    this.k = opts.spacing ?? 24;
    this.pos = initialPositions(g, opts.seed ?? 1, this.k);
    this.iterations = opts.iterations ?? defaultIterations(g.n);
    this.budget = opts.budgetMs ?? 0;
    this.disp = new Float32Array(g.n * 2);
    this.tree = new QuadTree(g.n);
    this.xs = new Float32Array(g.n);
    this.ys = new Float32Array(g.n);
    this.t0 = this.k * Math.sqrt(Math.max(g.n, 1)) * 0.06 + this.k;
    this.invSqrtDeg = new Float32Array(g.n);
    for (let i = 0; i < g.n; i++) this.invSqrtDeg[i] = 1 / Math.sqrt(Math.max(1, g.deg[i]!));
  }

  get done(): boolean {
    return this.iteration >= this.iterations || (this.budget > 0 && this.elapsed >= this.budget);
  }

  /** Runs steps for about `ms` milliseconds; true when finished. */
  slice(ms: number): boolean {
    const start = performance.now();
    while (!this.done) {
      this.step();
      if (performance.now() - start >= ms) break;
    }
    this.elapsed += performance.now() - start;
    return this.done;
  }

  /** Runs to completion (tests, the main-thread fallback for small graphs). */
  runAll(): Float32Array {
    while (!this.done) this.step();
    return this.pos;
  }

  step(): void {
    const { g, pos, disp, k } = this;
    const n = g.n;
    if (n === 0) {
      this.iteration++;
      return;
    }
    for (let i = 0; i < n; i++) {
      this.xs[i] = pos[i * 2]!;
      this.ys[i] = pos[i * 2 + 1]!;
    }
    this.tree.posX = this.xs;
    this.tree.posY = this.ys;
    this.tree.build(pos, n);
    disp.fill(0);

    // Repulsion (Barnes–Hut): k²/d from every cell that is far enough away.
    const k2 = k * k;
    const theta2 = 2.25; // coarse on purpose: a picture, not a simulation
    const t = this.tree;
    const stack = this.stack;
    for (let i = 0; i < n; i++) {
      const x = this.xs[i]!;
      const y = this.ys[i]!;
      let fx = 0;
      let fy = 0;
      let sp = 0;
      stack[sp++] = 0;
      while (sp > 0) {
        const id = stack[--sp]!;
        const m = t.mass[id]!;
        if (m === 0) continue;
        const dx = x - t.comx[id]!;
        const dy = y - t.comy[id]!;
        const d2 = dx * dx + dy * dy;
        const lf = t.leaf[id]!;
        if (lf === i) continue;
        const size = t.half[id]! * 2;
        if (lf !== -1 || size * size < theta2 * d2) {
          const dd = d2 + 0.01;
          const f = (k2 * m) / dd;
          fx += dx * f;
          fy += dy * f;
        } else {
          const b = id * 4;
          for (let q = 0; q < 4; q++) {
            const c = t.child[b + q]!;
            if (c !== -1 && sp < 508) stack[sp++] = c;
          }
        }
      }
      disp[i * 2] = fx;
      disp[i * 2 + 1] = fy;
    }

    // Attraction along edges: d²/k, softened at hubs.
    const ed = g.edges;
    for (let e = 0; e < g.edgeCount; e++) {
      const a = ed[e * 2]!;
      const b = ed[e * 2 + 1]!;
      const dx = pos[a * 2]! - pos[b * 2]!;
      const dy = pos[a * 2 + 1]! - pos[b * 2 + 1]!;
      const d = Math.sqrt(dx * dx + dy * dy) + 0.01;
      const f = d / k; // (d²/k) / d, applied to the unit vector below
      disp[a * 2] = disp[a * 2]! - dx * f * this.invSqrtDeg[a]!;
      disp[a * 2 + 1] = disp[a * 2 + 1]! - dy * f * this.invSqrtDeg[a]!;
      disp[b * 2] = disp[b * 2]! + dx * f * this.invSqrtDeg[b]!;
      disp[b * 2 + 1] = disp[b * 2 + 1]! + dy * f * this.invSqrtDeg[b]!;
    }

    // Gravity keeps stray components near the middle; cooling limits each move.
    const heat = this.t0 * Math.pow(1 - this.iteration / this.iterations, 1.5) + 0.5;
    const gravity = 0.9;
    for (let i = 0; i < n; i++) {
      let dx = disp[i * 2]! - pos[i * 2]! * gravity * 0.02;
      let dy = disp[i * 2 + 1]! - pos[i * 2 + 1]! * gravity * 0.02;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len > heat) {
        const s = heat / len;
        dx *= s;
        dy *= s;
      }
      pos[i * 2] = pos[i * 2]! + dx;
      pos[i * 2 + 1] = pos[i * 2 + 1]! + dy;
    }
    this.iteration++;
  }
}

/** Convenience: the settled positions of a graph. */
export function layoutSync(g: LayoutGraph, opts: LayoutOptions = {}): Float32Array {
  return new ForceLayout(g, opts).runAll();
}

const WEEK_MS = 7 * 86_400_000;

/** A deterministic 0..1 hash of a string. */
export function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100003) / 100003;
}

/**
 * The Timeline view: a horizontal river. x is time within the week, y is a
 * lane per kind with a stable jitter, so the same week always looks the same.
 */
export function timelineLayout(m: AtlasModel, weekStart: number, width = 2400, height = 600): Float32Array {
  const pos = new Float32Array(m.n * 2);
  const lanes = NODE_KINDS.length;
  const laneH = height / lanes;
  for (let i = 0; i < m.n; i++) {
    const t = m.at[i]! > 0 ? Math.min(1, Math.max(0, (m.at[i]! - weekStart) / WEEK_MS)) : 0.5;
    const lane = m.kind[i]!;
    pos[i * 2] = (t - 0.5) * width;
    pos[i * 2 + 1] = (lane - (lanes - 1) / 2) * laneH + (hash01(m.ids[i]!) - 0.5) * laneH * 0.8;
  }
  return pos;
}

/** The kind name of a node's lane (for lane labels). */
export function laneName(kind: number): NodeKindName {
  return NODE_KINDS[kind] ?? "file";
}
