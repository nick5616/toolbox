import type { CrateEntry } from "@/lib/api";

/** One row of the archive's contents: an entry from the listing, or a folder the entries imply. */
export interface TreeNode {
  /** The entry's path in the archive: the identity used for selection and for `Options.Entries`. */
  path: string;
  name: string;
  dir: boolean;
  /** The listing's own entry; null for a folder that only exists because of its children. */
  entry: CrateEntry | null;
  children: TreeNode[];
  /** Unpackable bytes: the file's own size, or everything under a folder (skipped entries don't count). */
  size: number;
  /** Compressed bytes (-1 when any part is unknown). */
  packed: number;
  /** Unix ms; a folder without its own time takes its newest child's. */
  modified: number;
  /** Unpackable files at or under the node. */
  files: number;
  encrypted: boolean;
  program: boolean;
  /** Why the entry is never unpacked ("" = it is). */
  skip: string;
}

export interface Tree {
  roots: TreeNode[];
  byPath: Map<string, TreeNode>;
}

const clean = (p: string): string => p.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");

function blank(path: string, name: string, dir: boolean): TreeNode {
  return { path, name, dir, entry: null, children: [], size: 0, packed: 0, modified: 0, files: 0, encrypted: false, program: false, skip: "" };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Folders first, then names in natural order. */
export const compareNodes = (a: TreeNode, b: TreeNode): number => (a.dir === b.dir ? collator.compare(a.name, b.name) : a.dir ? -1 : 1);

/**
 * Builds the folder tree from the flat entries of a listing. Folders missing
 * from the listing are made from the paths; an entry with an unsafe path
 * ("../x", "/abs") is never split into folders: it sits at the top, named by
 * its raw path, and is marked skipped.
 */
export function buildTree(entries: readonly CrateEntry[]): Tree {
  const byPath = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];

  const folder = (path: string): TreeNode => {
    const have = byPath.get(path);
    if (have) return have;
    const i = path.lastIndexOf("/");
    const node = blank(path, i < 0 ? path : path.slice(i + 1), true);
    byPath.set(path, node);
    (i < 0 ? roots : folder(path.slice(0, i)).children).push(node);
    return node;
  };

  for (const e of entries) {
    const unsafe = e.skip === "unsafe path";
    const path = unsafe ? e.path : clean(e.path);
    if (path === "" || path === ".") continue;
    let node = byPath.get(path);
    if (!node) {
      const i = unsafe ? -1 : path.lastIndexOf("/");
      node = blank(path, i < 0 ? path : path.slice(i + 1), e.dir);
      byPath.set(path, node);
      (i < 0 ? roots : folder(path.slice(0, i)).children).push(node);
    }
    node.entry = e;
    node.dir = e.dir;
    node.skip = e.skip;
    node.program = e.program;
    node.encrypted = e.encrypted;
    node.modified = e.modified;
    if (!e.dir) {
      node.size = e.size;
      node.packed = e.packed;
    }
  }

  const finish = (n: TreeNode): void => {
    n.children.sort(compareNodes);
    if (!n.dir) {
      n.files = n.skip ? 0 : 1;
      if (n.skip) n.size = 0;
      return;
    }
    let size = 0;
    let packed = 0;
    let files = 0;
    let modified = n.modified;
    for (const c of n.children) {
      finish(c);
      size += c.size;
      packed = packed < 0 || c.packed < 0 ? -1 : packed + c.packed;
      files += c.files;
      if (!n.modified && c.modified > modified) modified = c.modified;
      if (c.encrypted) n.encrypted = true;
    }
    n.size = size;
    n.packed = packed;
    n.files = files;
    n.modified = modified;
  };
  roots.sort(compareNodes);
  for (const r of roots) finish(r);
  return { roots, byPath };
}

export interface Row {
  node: TreeNode;
  depth: number;
}

const matches = (n: TreeNode, q: string): boolean => n.path.toLowerCase().includes(q);

/**
 * The rows to show, in order. A folder's children show while it is in
 * `expanded`. A filter shows every match and the folders leading to it, all
 * open; a folder that matches shows everything inside it.
 */
export function flatten(roots: readonly TreeNode[], expanded: ReadonlySet<string>, filter = ""): Row[] {
  const q = filter.trim().toLowerCase();
  const out: Row[] = [];
  if (q === "") {
    const walk = (nodes: readonly TreeNode[], depth: number) => {
      for (const node of nodes) {
        out.push({ node, depth });
        if (node.dir && expanded.has(node.path)) walk(node.children, depth + 1);
      }
    };
    walk(roots, 0);
    return out;
  }
  const hasMatch = (n: TreeNode): boolean => matches(n, q) || n.children.some(hasMatch);
  const walk = (nodes: readonly TreeNode[], depth: number, all: boolean) => {
    for (const node of nodes) {
      const self = matches(node, q);
      if (!all && !self && !hasMatch(node)) continue;
      out.push({ node, depth });
      if (node.dir) walk(node.children, depth + 1, all || self);
    }
  };
  walk(roots, 0, false);
  return out;
}

export interface Selection {
  selected: ReadonlySet<string>;
  /** The row a Shift-click extends from. */
  anchor: string | null;
}

export const NO_SELECTION: Selection = { selected: new Set(), anchor: null };

/**
 * A click on a row: plain = just that row; Ctrl/Cmd = toggle it; Shift = the
 * range from the anchor (added to the selection when Ctrl is also held).
 * `order` is the visible row paths.
 */
export function clickSelect(sel: Selection, order: readonly string[], path: string, mods: { shift?: boolean; ctrl?: boolean }): Selection {
  if (mods.shift && sel.anchor !== null) {
    const a = order.indexOf(sel.anchor);
    const b = order.indexOf(path);
    if (a >= 0 && b >= 0) {
      const next = new Set(mods.ctrl ? sel.selected : []);
      for (const p of order.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(p);
      return { selected: next, anchor: sel.anchor };
    }
  }
  if (mods.ctrl) {
    const next = new Set(sel.selected);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    return { selected: next, anchor: path };
  }
  return { selected: new Set([path]), anchor: path };
}

export function selectAll(order: readonly string[]): Selection {
  return { selected: new Set(order), anchor: order[0] ?? null };
}

/**
 * What to put in `Options.Entries` for a selection: the selected paths
 * without any that sit under another selected folder, and without entries
 * Crate never unpacks.
 */
export function entriesToUnpack(selected: ReadonlySet<string>, byPath: ReadonlyMap<string, TreeNode>): string[] {
  const out: string[] = [];
  for (const path of selected) {
    const node = byPath.get(path);
    if (!node || node.skip) continue;
    let covered = false;
    for (let i = path.lastIndexOf("/"); i > 0 && !covered; i = path.lastIndexOf("/", i - 1)) covered = selected.has(path.slice(0, i));
    if (!covered) out.push(path);
  }
  return out.sort(collator.compare);
}

/** How much a set of entries unpacks: files and bytes. */
export function selectionTotals(paths: readonly string[], byPath: ReadonlyMap<string, TreeNode>): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const p of paths) {
    const n = byPath.get(p);
    if (!n) continue;
    files += n.files;
    bytes += n.size;
  }
  return { files, bytes };
}

/** Every folder path (to expand all). */
export function folderPaths(byPath: ReadonlyMap<string, TreeNode>): string[] {
  return [...byPath.values()].filter((n) => n.dir).map((n) => n.path);
}

/** A plain-text list of the entries (Copy list): one path per line, folders with a trailing slash. */
export function listText(entries: readonly CrateEntry[]): string {
  return entries.map((e) => (e.dir ? `${clean(e.path)}/` : e.path)).join("\n");
}
