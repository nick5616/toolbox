import type { NoteListing, NoteRow } from "@/lib/api";

/** One row of the left tree: a folder or a note. */
export interface TreeNode {
  kind: "folder" | "note";
  /** Display name: a folder's name, a note's title. */
  name: string;
  /** Folder path (relative to Notes/) or note path. */
  path: string;
  depth: number;
  row?: NoteRow;
  children: TreeNode[];
}

export type SectionId = "projects" | "notes" | "daily";

export interface Section {
  id: SectionId;
  label: string;
  nodes: TreeNode[];
  /** Notes in the section (after filtering). */
  count: number;
}

export const PROJECTS_FOLDER = "Projects";
export const DAILY_FOLDER = "Daily";

/** A filter such as "#synth" matches tags; anything else matches title and path. */
export function matchesFilter(row: NoteRow, filter: string): boolean {
  const f = filter.trim().toLowerCase();
  if (!f) return true;
  return f.split(/\s+/).every((word) => {
    if (word.startsWith("#") && word.length > 1) return (row.tags ?? []).some((t) => t.startsWith(word.slice(1)));
    return row.title.toLowerCase().includes(word) || row.path.toLowerCase().includes(word);
  });
}

function insert(root: TreeNode[], row: NoteRow, relPath: string[], depth0: number, prefix: string) {
  let level = root;
  for (let i = 0; i < relPath.length - 1; i++) {
    const name = relPath[i]!;
    const path = `${prefix}${relPath.slice(0, i + 1).join("/")}`;
    let folder = level.find((n) => n.kind === "folder" && n.name === name);
    if (!folder) {
      folder = { kind: "folder", name, path, depth: depth0 + i, children: [] };
      level.push(folder);
    }
    level = folder.children;
  }
  level.push({ kind: "note", name: row.title, path: row.path, depth: depth0 + relPath.length - 1, row, children: [] });
}

function sortNodes(nodes: TreeNode[]) {
  nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) : a.kind === "folder" ? -1 : 1));
  for (const n of nodes) sortNodes(n.children);
}

/**
 * The tree's three sections (SPEC §B2.2): Projects (Notes/Projects/…), Daily
 * (Notes/Daily/YYYY-MM-DD.md, newest first) and Notes (everything else, with
 * its folders). Folders that hold no matching note are left out while
 * filtering; empty folders show only without a filter.
 */
export function buildSections(list: NoteListing, filter = ""): Section[] {
  const projects: TreeNode[] = [];
  const notes: TreeNode[] = [];
  const daily: TreeNode[] = [];
  let np = 0;
  let nn = 0;
  let nd = 0;
  for (const row of list.notes ?? []) {
    if (!matchesFilter(row, filter)) continue;
    const parts = row.path.split("/");
    if (row.daily) {
      daily.push({ kind: "note", name: row.daily, path: row.path, depth: 0, row, children: [] });
      nd++;
    } else if (parts[0] === PROJECTS_FOLDER && parts.length > 1) {
      insert(projects, row, parts.slice(1), 0, `${PROJECTS_FOLDER}/`);
      np++;
    } else {
      insert(notes, row, parts, 0, "");
      nn++;
    }
  }
  if (!filter.trim()) {
    for (const f of list.folders ?? []) {
      const parts = f.split("/");
      if (parts[0] === DAILY_FOLDER) continue;
      const inProjects = parts[0] === PROJECTS_FOLDER;
      const root = inProjects ? projects : notes;
      const rel = inProjects ? parts.slice(1) : parts;
      if (rel.length === 0) continue;
      let level = root;
      rel.forEach((name, i) => {
        let folder = level.find((n) => n.kind === "folder" && n.name === name);
        if (!folder) {
          folder = { kind: "folder", name, path: `${inProjects ? `${PROJECTS_FOLDER}/` : ""}${rel.slice(0, i + 1).join("/")}`, depth: i, children: [] };
          level.push(folder);
        }
        level = folder.children;
      });
    }
  }
  sortNodes(projects);
  sortNodes(notes);
  daily.sort((a, b) => b.name.localeCompare(a.name));
  return [
    { id: "projects", label: "Projects", nodes: projects, count: np },
    { id: "notes", label: "Notes", nodes: notes, count: nn },
    { id: "daily", label: "Daily", nodes: daily, count: nd },
  ];
}

/** The nodes of a section as a flat, ordered list honouring collapsed folders. */
export function flatten(nodes: readonly TreeNode[], collapsed: ReadonlySet<string>): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (list: readonly TreeNode[]) => {
    for (const n of list) {
      out.push(n);
      if (n.kind === "folder" && !collapsed.has(n.path)) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}
