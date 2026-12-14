/**
 * Atlas's graph model (Phase 28 Part B §B2.6): the typed-array form of the
 * graph Go assembles (`AtlasService.All/Around/Timeline`). No React, no DOM:
 * the renderer, the layout worker and the tests all read this.
 */

/** Node kinds in a fixed order: the index is the node's colour slot. */
export const NODE_KINDS = ["note", "project", "file", "tool", "pipeline", "tag"] as const;
export type NodeKindName = (typeof NODE_KINDS)[number];

/** Edge kinds in a fixed order. */
export const EDGE_KINDS = ["link", "embed", "project-file", "project-note", "lineage", "made-by", "run", "tag", "uses"] as const;
export type EdgeKindName = (typeof EDGE_KINDS)[number];

/** The wire shape (the generated bindings' Graph, widened to plain strings). */
export interface WireGraph {
  nodes: { kind: string; ref: string; label: string; path?: string; at: number; running: boolean; deg: number }[] | null;
  edges: { a: number; b: number; kind: string }[] | null;
  total: number;
  truncated: boolean;
  center: number;
}

export interface AtlasModel {
  /** Node count. */
  n: number;
  /** Per node: index into NODE_KINDS. */
  kind: Uint8Array;
  /** Per node: 1 = running work (ember). */
  running: Uint8Array;
  /** Per node: 0..1, 1 = touched just now. */
  recency: Float32Array;
  /** Per node: Unix ms (0 = unknown). */
  at: Float64Array;
  /** Per node: degree. */
  deg: Uint32Array;
  labels: string[];
  refs: string[];
  /** Per node: the absolute path of a note or file ("" for the others). */
  paths: string[];
  /** The Go-side NodeID ("file:C:\x.png"), the key every service call takes. */
  ids: string[];
  /** Edges as pairs: edges[2i], edges[2i+1]. */
  edges: Uint32Array;
  edgeKind: Uint8Array;
  edgeCount: number;
  /** Undirected adjacency in CSR form: neighbours of i are adj[start[i]..start[i+1]). */
  adjStart: Uint32Array;
  adj: Uint32Array;
  /** The node an Around view is about; -1 = none. */
  center: number;
  total: number;
  truncated: boolean;
}

const DAY = 86_400_000;

/** Brightness from age: a day-old thing is bright, a year-old thing is faint but visible. */
export function recencyOf(at: number, now: number): number {
  if (!at || at <= 0) return 0.08;
  const days = Math.max(0, (now - at) / DAY);
  return Math.min(1, Math.max(0.12, Math.exp(-days / 45)));
}

export function emptyModel(): AtlasModel {
  return buildModel({ nodes: [], edges: [], total: 0, truncated: false, center: -1 }, 0);
}

/** Builds the model. `now` is Unix ms (a parameter so tests are deterministic). */
export function buildModel(g: WireGraph, now: number): AtlasModel {
  const nodes = g.nodes ?? [];
  const rawEdges = g.edges ?? [];
  const n = nodes.length;
  const kind = new Uint8Array(n);
  const running = new Uint8Array(n);
  const recency = new Float32Array(n);
  const at = new Float64Array(n);
  const deg = new Uint32Array(n);
  const labels: string[] = new Array<string>(n);
  const refs: string[] = new Array<string>(n);
  const paths: string[] = new Array<string>(n);
  const ids: string[] = new Array<string>(n);
  for (let i = 0; i < n; i++) {
    const nd = nodes[i]!;
    const k = NODE_KINDS.indexOf(nd.kind as NodeKindName);
    kind[i] = k < 0 ? 2 : k;
    running[i] = nd.running ? 1 : 0;
    at[i] = nd.at;
    recency[i] = recencyOf(nd.at, now);
    labels[i] = nd.label;
    refs[i] = nd.ref;
    paths[i] = nd.path ?? "";
    ids[i] = `${nd.kind}:${nd.ref}`;
  }
  let m = 0;
  for (const e of rawEdges) if (e.a >= 0 && e.b >= 0 && e.a < n && e.b < n && e.a !== e.b) m++;
  const edges = new Uint32Array(m * 2);
  const edgeKind = new Uint8Array(m);
  let w = 0;
  for (const e of rawEdges) {
    if (!(e.a >= 0 && e.b >= 0 && e.a < n && e.b < n && e.a !== e.b)) continue;
    edges[w * 2] = e.a;
    edges[w * 2 + 1] = e.b;
    const k = EDGE_KINDS.indexOf(e.kind as EdgeKindName);
    edgeKind[w] = k < 0 ? 0 : k;
    deg[e.a]!++;
    deg[e.b]!++;
    w++;
  }
  const adjStart = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) adjStart[i + 1] = adjStart[i]! + deg[i]!;
  const fill = adjStart.slice(0, n);
  const adj = new Uint32Array(m * 2);
  for (let i = 0; i < m; i++) {
    const a = edges[i * 2]!;
    const b = edges[i * 2 + 1]!;
    adj[fill[a]!++] = b;
    adj[fill[b]!++] = a;
  }
  return { n, kind, running, recency, at, deg, labels, refs, paths, ids, edges, edgeKind, edgeCount: m, adjStart, adj, center: g.center ?? -1, total: g.total, truncated: g.truncated };
}

/** The neighbours of node i. */
export function neighbours(m: AtlasModel, i: number): Uint32Array {
  return m.adj.subarray(m.adjStart[i]!, m.adjStart[i + 1]!);
}

/** Breadth-first shortest path from a to b (inclusive), or [] when they aren't connected. */
export function shortestPath(m: AtlasModel, a: number, b: number): number[] {
  if (a < 0 || b < 0 || a >= m.n || b >= m.n) return [];
  if (a === b) return [a];
  const prev = new Int32Array(m.n).fill(-1);
  prev[a] = a;
  const queue = new Uint32Array(m.n);
  let head = 0;
  let tail = 0;
  queue[tail++] = a;
  while (head < tail) {
    const cur = queue[head++]!;
    for (let k = m.adjStart[cur]!; k < m.adjStart[cur + 1]!; k++) {
      const nb = m.adj[k]!;
      if (prev[nb] !== -1) continue;
      prev[nb] = cur;
      if (nb === b) {
        const path = [b];
        for (let x = b; x !== a; ) {
          x = prev[x]!;
          path.push(x);
        }
        return path.reverse();
      }
      queue[tail++] = nb;
    }
  }
  return [];
}

/** Nodes within `hops` of i, nearest first (i itself first). */
export function withinHops(m: AtlasModel, i: number, hops: number): number[] {
  if (i < 0 || i >= m.n) return [];
  const dist = new Int16Array(m.n).fill(-1);
  dist[i] = 0;
  const out = [i];
  for (let head = 0; head < out.length; head++) {
    const cur = out[head]!;
    if (dist[cur]! >= hops) continue;
    for (let k = m.adjStart[cur]!; k < m.adjStart[cur + 1]!; k++) {
      const nb = m.adj[k]!;
      if (dist[nb] === -1) {
        dist[nb] = dist[cur]! + 1;
        out.push(nb);
      }
    }
  }
  return out;
}

/** Case-insensitive label search; best (shortest label, then most connected) first. */
export function searchLabels(m: AtlasModel, query: string, limit = 50): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: number[] = [];
  for (let i = 0; i < m.n; i++) if (m.labels[i]!.toLowerCase().includes(q)) hits.push(i);
  hits.sort((a, b) => {
    const sa = m.labels[a]!.toLowerCase().startsWith(q) ? 0 : 1;
    const sb = m.labels[b]!.toLowerCase().startsWith(q) ? 0 : 1;
    return sa - sb || m.labels[a]!.length - m.labels[b]!.length || m.deg[b]! - m.deg[a]! || a - b;
  });
  return hits.slice(0, limit);
}
