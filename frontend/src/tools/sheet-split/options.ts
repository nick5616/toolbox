import {
  SheetCaptionPlace,
  SheetNameMode,
  SheetOutFormat,
  SheetSplitMode,
  type SheetCellEdit,
  type SheetGrid,
  type SheetPagePlan,
  type SheetPlan,
  type SheetRect,
  type SheetSplitOptions,
  type SheetSplitStepOptions,
} from "@/lib/api";

/** Mirrors Go's DefaultOptions() (modules/sheetsplit) and the step's defaults. */
export const DEFAULT_GRID: SheetGrid = {
  rows: 4,
  cols: 4,
  top: 2,
  right: 3,
  bottom: 2,
  left: 3,
  gapX: 3,
  gapY: 2,
  caption: SheetCaptionPlace.CaptionBelow,
  captionSize: 8,
  exact: false,
};

export const DEFAULT_SPLIT_OPTIONS: SheetSplitOptions = {
  mode: SheetSplitMode.ModeAuto,
  name: SheetNameMode.NameCaptions,
  pattern: "{sheet} p{page} {n}",
  format: SheetOutFormat.FormatKeep,
  sensitivity: 0.5,
  trim: 0,
  dpi: 300,
  includeLayers: false,
  minSide: 64,
  captions: true,
  grid: DEFAULT_GRID,
  edits: null,
};

export const MODE_OPTIONS: Array<{ value: SheetSplitMode; label: string; tip: string }> = [
  { value: SheetSplitMode.ModeAuto, label: "Auto", tip: "Use the PDF's own pictures if it has them, otherwise find them on the page" },
  { value: SheetSplitMode.ModePDFPictures, label: "PDF pictures", tip: "Take the pictures embedded in the PDF, unchanged" },
  { value: SheetSplitMode.ModeFind, label: "Find on page", tip: "Look at each page and find the pictures (scans, flattened PDFs, images)" },
  { value: SheetSplitMode.ModeGrid, label: "Grid", tip: "Say how many rows and columns there are and where" },
];

export const NAME_OPTIONS: Array<{ value: SheetNameMode; label: string; tip: string }> = [
  { value: SheetNameMode.NameCaptions, label: "From captions", tip: "Name each picture after the caption under it, like DSC09967" },
  { value: SheetNameMode.NamePattern, label: "Pattern", tip: "Name pictures with a pattern you write" },
];

export const FORMAT_OPTIONS: Array<{ value: SheetOutFormat; label: string; tip: string }> = [
  { value: SheetOutFormat.FormatKeep, label: "Keep as embedded", tip: "Embedded JPEGs unchanged; everything else PNG" },
  { value: SheetOutFormat.FormatJPEG, label: "JPEG", tip: "JPEG quality 95 (embedded JPEGs still unchanged)" },
  { value: SheetOutFormat.FormatPNG, label: "PNG", tip: "Lossless PNG" },
];

export const CAPTION_PLACES: Array<{ value: SheetCaptionPlace; label: string }> = [
  { value: SheetCaptionPlace.CaptionBelow, label: "Below" },
  { value: SheetCaptionPlace.CaptionAbove, label: "Above" },
  { value: SheetCaptionPlace.CaptionNone, label: "None" },
];

export const PATTERN_TOKENS = ["{sheet}", "{page}", "{row}", "{col}", "{n}", "{caption}"] as const;
export const GRID_LIMITS = {
  rows: [1, 40],
  cols: [1, 40],
  margin: [0, 45],
  gap: [0, 30],
  captionSize: [0, 40],
} as const;

// ---- sanitising ----

function oneOf<T extends string>(enumObj: Record<string, T>, v: unknown, d: T, allowEmpty = false): T {
  if (typeof v !== "string") return d;
  if (v === "" && !allowEmpty) return d;
  return Object.values(enumObj).includes(v as T) ? (v as T) : d;
}

function clamp(v: unknown, d: number, lo: number, hi: number, integer = false): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return d;
  const n = Math.min(hi, Math.max(lo, v));
  return integer ? Math.round(n) : n;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function sanitizeGrid(saved: unknown, d: SheetGrid = DEFAULT_GRID): SheetGrid {
  const g = isRecord(saved) ? saved : {};
  const [m0, m1] = GRID_LIMITS.margin;
  const [g0, g1] = GRID_LIMITS.gap;
  return {
    rows: clamp(g.rows, d.rows, GRID_LIMITS.rows[0], GRID_LIMITS.rows[1], true),
    cols: clamp(g.cols, d.cols, GRID_LIMITS.cols[0], GRID_LIMITS.cols[1], true),
    top: clamp(g.top, d.top, m0, m1),
    right: clamp(g.right, d.right, m0, m1),
    bottom: clamp(g.bottom, d.bottom, m0, m1),
    left: clamp(g.left, d.left, m0, m1),
    gapX: clamp(g.gapX, d.gapX, g0, g1),
    gapY: clamp(g.gapY, d.gapY, g0, g1),
    caption: oneOf(SheetCaptionPlace as Record<string, SheetCaptionPlace>, g.caption, d.caption),
    captionSize: clamp(g.captionSize, d.captionSize, GRID_LIMITS.captionSize[0], GRID_LIMITS.captionSize[1]),
    exact: typeof g.exact === "boolean" ? g.exact : d.exact,
  };
}

/** Saved options → valid options (edits are never remembered). */
export function sanitizeSplitOptions(saved: unknown, d: SheetSplitOptions = DEFAULT_SPLIT_OPTIONS): SheetSplitOptions {
  const s = isRecord(saved) ? saved : {};
  const pattern = typeof s.pattern === "string" && s.pattern.trim() !== "" ? s.pattern.slice(0, 200) : d.pattern;
  return {
    mode: oneOf(SheetSplitMode as Record<string, SheetSplitMode>, s.mode, d.mode),
    name: oneOf(SheetNameMode as Record<string, SheetNameMode>, s.name, d.name),
    pattern,
    format: oneOf(SheetOutFormat as Record<string, SheetOutFormat>, s.format, d.format),
    sensitivity: clamp(s.sensitivity, d.sensitivity, 0, 1),
    trim: clamp(s.trim, d.trim, 0, 50, true),
    dpi: clamp(s.dpi, d.dpi, 72, 600, true),
    includeLayers: typeof s.includeLayers === "boolean" ? s.includeLayers : d.includeLayers,
    minSide: clamp(s.minSide, d.minSide, 0, 2000, true),
    captions: typeof s.captions === "boolean" ? s.captions : d.captions,
    grid: sanitizeGrid(s.grid, d.grid),
    edits: null,
  };
}

/** Options → pipeline step options (no per-page edits). */
export function toStepOptions(o: SheetSplitOptions): SheetSplitStepOptions {
  return {
    mode: o.mode,
    name: o.name,
    pattern: o.pattern,
    format: o.format,
    sensitivity: o.sensitivity,
    trim: o.trim,
    dpi: o.dpi,
    includeLayers: o.includeLayers,
    minSide: o.minSide,
    captions: o.captions,
    grid: o.grid,
  };
}

// ---- naming ----

export interface NameVars {
  sheet: string;
  page: number;
  row: number;
  col: number;
  n: number;
  caption: string;
}

/** "name.pdf" → "name". */
export function stem(file: string): string {
  const base = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

/** Expands the pattern the way the preview and the file names read: unknown tokens stay as typed. */
export function expandPattern(pattern: string, v: NameVars): string {
  const map: Record<string, string> = {
    sheet: v.sheet,
    page: String(v.page),
    row: String(v.row),
    col: String(v.col),
    n: String(v.n),
    caption: v.caption.replace(/\.[A-Za-z0-9]{2,5}$/, ""),
  };
  return pattern.replace(/\{([a-z_]+)\}/g, (all, name: string) => map[name] ?? all);
}

/** Why a pattern can't be used ("" when fine). */
export function patternProblem(pattern: string, lenient = false): string {
  if (pattern.trim() === "") return "Write a pattern, e.g. {sheet} p{page} {n}";
  // A pipeline step also takes the run's own {variables}, so only the characters are checked there.
  if (lenient) return /[\\/:*?"<>|]/.test(pattern.replace(/\{[^{}]*\}/g, "")) ? "A file name can't contain \\ / : * ? \" < > |" : "";
  const known = new Set(PATTERN_TOKENS.map((t) => t.slice(1, -1)));
  const unknown = [...pattern.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1] ?? "").filter((t) => !known.has(t));
  if (unknown.length > 0) return `Unknown ${unknown.map((t) => `{${t}}`).join(" ")}. Use ${PATTERN_TOKENS.join(" ")}.`;
  if (/[\\/:*?"<>|]/.test(pattern.replace(/\{[^{}]*\}/g, ""))) return "A file name can't contain \\ / : * ? \" < > |";
  return "";
}

/** The label under a box: the caption when names come from captions, else the pattern's result. */
export function chipLabel(opts: Pick<SheetSplitOptions, "name" | "pattern">, vars: NameVars): string {
  if (opts.name === SheetNameMode.NameCaptions && vars.caption !== "") return stem(vars.caption);
  return expandPattern(opts.pattern, vars);
}

// ---- grid maths (the Go side uses the same formula) ----

export interface GridCell {
  n: number;
  row: number;
  col: number;
  /** The picture's box in page units. */
  box: SheetRect;
  /** The caption band, "" place = none. */
  captionBox: SheetRect | null;
}

/**
 * Cells of a grid on a page of width × height. Margins/gaps are % of the page's
 * width (left/right/gapX) or height (top/bottom/gapY); the caption band is
 * `captionSize` % of a cell's height, below or above its picture. Reading
 * order: row by row.
 */
export function gridBoxes(g: SheetGrid, width: number, height: number): GridCell[] {
  const rows = Math.max(1, Math.round(g.rows));
  const cols = Math.max(1, Math.round(g.cols));
  const left = (width * g.left) / 100;
  const right = (width * g.right) / 100;
  const top = (height * g.top) / 100;
  const bottom = (height * g.bottom) / 100;
  const gx = (width * g.gapX) / 100;
  const gy = (height * g.gapY) / 100;
  const cw = Math.max(0, (width - left - right - gx * (cols - 1)) / cols);
  const ch = Math.max(0, (height - top - bottom - gy * (rows - 1)) / rows);
  const capH = g.caption === SheetCaptionPlace.CaptionNone ? 0 : (ch * g.captionSize) / 100;
  const out: GridCell[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = left + c * (cw + gx);
      const y = top + r * (ch + gy);
      let pic: SheetRect = { x, y, w: cw, h: ch - capH };
      let cap: SheetRect | null = null;
      if (g.caption === SheetCaptionPlace.CaptionBelow && capH > 0) cap = { x, y: y + ch - capH, w: cw, h: capH };
      if (g.caption === SheetCaptionPlace.CaptionAbove && capH > 0) {
        pic = { x, y: y + capH, w: cw, h: ch - capH };
        cap = { x, y, w: cw, h: capH };
      }
      out.push({ n: r * cols + c + 1, row: r + 1, col: c + 1, box: pic, captionBox: cap });
    }
  }
  return out;
}

// ---- box dragging ----

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
export const MIN_BOX = 8;

/** Moves one edge or corner of `box` by (dx, dy) page units, staying on the page and at least MIN_BOX big. */
export function dragBox(box: SheetRect, handle: Handle, dx: number, dy: number, pageW: number, pageH: number): SheetRect {
  let x0 = box.x;
  let y0 = box.y;
  let x1 = box.x + box.w;
  let y1 = box.y + box.h;
  if (handle.includes("w")) x0 = Math.min(x1 - MIN_BOX, Math.max(0, x0 + dx));
  if (handle.includes("e")) x1 = Math.max(x0 + MIN_BOX, Math.min(pageW, x1 + dx));
  if (handle.includes("n")) y0 = Math.min(y1 - MIN_BOX, Math.max(0, y0 + dy));
  if (handle.includes("s")) y1 = Math.max(y0 + MIN_BOX, Math.min(pageH, y1 + dy));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** A box from two corners (drawing a new box), clamped to the page; null when it is too small. */
export function boxFromCorners(ax: number, ay: number, bx: number, by: number, pageW: number, pageH: number): SheetRect | null {
  const x0 = Math.max(0, Math.min(ax, bx));
  const y0 = Math.max(0, Math.min(ay, by));
  const x1 = Math.min(pageW, Math.max(ax, bx));
  const y1 = Math.min(pageH, Math.max(ay, by));
  if (x1 - x0 < MIN_BOX || y1 - y0 < MIN_BOX) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// ---- edits ----

export type Edits = Record<string, SheetCellEdit[]>;
export const ALL_PAGES = "*";
const ZERO_BOX: SheetRect = { x: 0, y: 0, w: 0, h: 0 };

export function hasBox(b: SheetRect): boolean {
  return b.w > 0 && b.h > 0;
}

/** The edit list in force on a page: its own, else the "every page" list. */
export function pageEdits(edits: Edits | null, page: number): SheetCellEdit[] {
  return edits?.[String(page)] ?? edits?.[ALL_PAGES] ?? [];
}

export function hasAnyEdits(edits: Edits | null): boolean {
  return edits !== null && Object.values(edits).some((l) => l.length > 0);
}

/** One box as drawn: a found cell with its edit applied, or a box the user added. */
export interface ShownCell {
  /** Stable React key. */
  key: string;
  /** Cell number on the base plan; 0 for an added box. */
  n: number;
  row: number;
  col: number;
  box: SheetRect;
  caption: string;
  excluded: boolean;
  edited: boolean;
  /** Index into the page's edit list, or -1. */
  editIndex: number;
}

export interface BaseCell {
  n: number;
  row: number;
  col: number;
  box: SheetRect;
  caption: string;
}

export function shownCells(cells: readonly BaseCell[], list: readonly SheetCellEdit[]): ShownCell[] {
  const out: ShownCell[] = cells.map((c) => {
    const i = list.findIndex((e) => e.n === c.n);
    const e = i >= 0 ? list[i] : undefined;
    return {
      key: `c${c.n}`,
      n: c.n,
      row: c.row,
      col: c.col,
      box: e && hasBox(e.box) ? e.box : c.box,
      caption: c.caption,
      excluded: e?.exclude === true,
      edited: e !== undefined,
      editIndex: i,
    };
  });
  list.forEach((e, i) => {
    if (e.n === 0 && hasBox(e.box)) out.push({ key: `a${i}`, n: 0, row: 0, col: 0, box: e.box, caption: "", excluded: false, edited: true, editIndex: i });
  });
  return out;
}

/** Writes a page's edit list (an empty list is dropped unless it overrides "every page"). */
export function withPageEdits(edits: Edits | null, page: number, list: SheetCellEdit[]): Edits | null {
  const next: Edits = { ...(edits ?? {}) };
  if (list.length === 0 && next[ALL_PAGES] === undefined) delete next[String(page)];
  else next[String(page)] = list;
  return Object.keys(next).length > 0 ? next : null;
}

/** Click on a box: leave it out, or put it back. A box the user added is removed instead. */
export function toggleExclude(list: readonly SheetCellEdit[], cell: ShownCell): SheetCellEdit[] {
  if (cell.n === 0) return list.filter((_, i) => i !== cell.editIndex);
  const e = cell.editIndex >= 0 ? list[cell.editIndex] : undefined;
  if (!e) return [...list, { n: cell.n, exclude: true, box: ZERO_BOX }];
  const flipped = { ...e, exclude: !e.exclude };
  if (!flipped.exclude && !hasBox(flipped.box)) return list.filter((_, i) => i !== cell.editIndex);
  return list.map((x, i) => (i === cell.editIndex ? flipped : x));
}

/** A box's new position. */
export function setCellBox(list: readonly SheetCellEdit[], cell: ShownCell, box: SheetRect): SheetCellEdit[] {
  const e = cell.editIndex >= 0 ? list[cell.editIndex] : undefined;
  if (!e) return [...list, { n: cell.n, exclude: false, box }];
  return list.map((x, i) => (i === cell.editIndex ? { ...x, box } : x));
}

export function addCellBox(list: readonly SheetCellEdit[], box: SheetRect): SheetCellEdit[] {
  return [...list, { n: 0, exclude: false, box }];
}

function delta(list: readonly SheetCellEdit[]): number {
  let d = 0;
  for (const e of list) {
    if (e.n === 0) d += hasBox(e.box) && !e.exclude ? 1 : 0;
    else if (e.exclude) d -= 1;
  }
  return d;
}

/** The picture count once the user's edits are applied to the plan's estimate. */
export function countAfterEdits(estimate: number, pages: number, edits: Edits | null): number {
  if (!edits) return estimate;
  const own = Object.keys(edits).filter((k) => k !== ALL_PAGES && Number(k) >= 1 && Number(k) <= pages);
  let total = estimate;
  for (const k of own) total += delta(edits[k] ?? []);
  const all = edits[ALL_PAGES];
  if (all) total += delta(all) * Math.max(0, pages - own.length);
  return Math.max(0, total);
}

// ---- keys, summaries ----

/** What changes the boxes found: when it changes the preview is analysed again and edits are dropped. */
export function detectKey(o: SheetSplitOptions): string {
  const grid = o.mode === SheetSplitMode.ModeGrid ? [o.grid.rows, o.grid.cols] : 0;
  return JSON.stringify([o.mode, o.sensitivity, o.trim, o.dpi, o.includeLayers, o.minSide, o.captions, grid]);
}

export function formatCount(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

export function plural(n: number, one: string, many: string): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

/** "1,284 pictures on 81 pages · named from captions" ("about" when the count is extrapolated). */
export function planSummary(plan: SheetPlan, o: SheetSplitOptions, count: number): string {
  const about = plan.exact || o.mode === SheetSplitMode.ModeGrid ? "" : "about ";
  const named =
    o.name === SheetNameMode.NameCaptions && o.captions
      ? plan.hasText || o.mode !== SheetSplitMode.ModePDFPictures
        ? "named from captions"
        : "no captions in this PDF, named by pattern"
      : "named by pattern";
  return `${about}${plural(count, "picture", "pictures")} on ${plural(plan.pages, "page", "pages")} · ${named}`;
}

export function advancedSummary(o: SheetSplitOptions): string {
  const fmt = FORMAT_OPTIONS.find((f) => f.value === o.format)?.label ?? "";
  const parts = [fmt];
  if (o.mode === SheetSplitMode.ModeFind || o.mode === SheetSplitMode.ModeAuto) parts.push(`sensitivity ${Math.round(o.sensitivity * 100)}%`);
  if (o.trim > 0) parts.push(`trim ${o.trim}px`);
  parts.push(`skip under ${o.minSide}px`);
  return parts.join(" · ");
}

/** The result a finished `sheet-split` job reports (job.resultJson). */
export interface ParsedSplitResult {
  folder: string;
  manifest: string;
  written: number;
  skipped: number;
  pages: number;
  named: number;
  warning: string;
}

export function parseSplitResult(json: string | null | undefined): ParsedSplitResult | null {
  if (!json) return null;
  try {
    const v: unknown = JSON.parse(json);
    if (!isRecord(v) || typeof v.folder !== "string" || v.folder === "") return null;
    const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
    return {
      folder: v.folder,
      manifest: typeof v.manifest === "string" ? v.manifest : "",
      written: n(v.written),
      skipped: n(v.skipped),
      pages: n(v.pages),
      named: n(v.named),
      warning: typeof v.warning === "string" ? v.warning : "",
    };
  } catch {
    return null;
  }
}

/** Page size to draw a plan on (page units). */
export function pageSize(p: SheetPagePlan | null): { w: number; h: number } {
  return { w: p && p.width > 0 ? p.width : 1, h: p && p.height > 0 ? p.height : 1 };
}
