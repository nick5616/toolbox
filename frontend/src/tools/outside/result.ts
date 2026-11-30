// What an outside tool's run returned (SPEC §4, "The result object"). The job's
// result JSON is unknown to the bindings, so it is parsed defensively here.

export type ColumnType = "text" | "number" | "file";

export interface ResultColumn {
  id: string;
  label: string;
  type: ColumnType;
}

export type ResultCell = string | number | boolean | null;
export type ResultRowData = Record<string, ResultCell>;

export interface ResultTableData {
  columns: ResultColumn[];
  rows: ResultRowData[];
}

export interface ResultOutput {
  path: string;
  role: string;
}

export interface ParsedResult {
  summary: string;
  vars: Record<string, string>;
  table: ResultTableData | null;
  /** The files the run reported (W1 adds them to the result); the job's own outputs are the source of truth. */
  outputs: ResultOutput[];
}

/** Go's limits (SPEC §4): the view never renders more, whatever it is given. */
export const MAX_TABLE_ROWS = 5000;
export const MAX_TABLE_COLUMNS = 12;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function cell(v: unknown): ResultCell {
  if (typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
}

function parseTable(raw: unknown): ResultTableData | null {
  if (!isObject(raw) || !Array.isArray(raw.columns)) return null;
  const columns: ResultColumn[] = [];
  for (const c of raw.columns.slice(0, MAX_TABLE_COLUMNS)) {
    if (!isObject(c) || typeof c.id !== "string" || c.id === "") continue;
    const type: ColumnType = c.type === "number" || c.type === "file" ? c.type : "text";
    columns.push({ id: c.id, label: typeof c.label === "string" && c.label !== "" ? c.label : c.id, type });
  }
  if (columns.length === 0) return null;
  const rows: ResultRowData[] = [];
  for (const r of Array.isArray(raw.rows) ? raw.rows.slice(0, MAX_TABLE_ROWS) : []) {
    if (!isObject(r)) continue;
    rows.push(Object.fromEntries(columns.map((c) => [c.id, cell(r[c.id])])));
  }
  return { columns, rows };
}

/** Parses a job's `resultJson`; null when there is nothing to show. Never throws. */
export function parseOutsideResult(json: string | undefined | null): ParsedResult | null {
  if (!json) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;
  const vars: Record<string, string> = {};
  if (isObject(raw.vars)) for (const [k, v] of Object.entries(raw.vars)) if (typeof v === "string") vars[k] = v;
  const outputs: ResultOutput[] = [];
  if (Array.isArray(raw.outputs)) {
    for (const o of raw.outputs) {
      if (isObject(o) && typeof o.path === "string" && o.path !== "") outputs.push({ path: o.path, role: typeof o.role === "string" ? o.role : "" });
    }
  }
  const result: ParsedResult = { summary: typeof raw.summary === "string" ? raw.summary : "", vars, table: parseTable(raw.table), outputs };
  if (result.summary === "" && result.table === null && Object.keys(vars).length === 0 && outputs.length === 0) return null;
  return result;
}

export interface SortState {
  column: string;
  dir: "asc" | "desc";
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function compare(a: ResultCell, b: ResultCell, type: ColumnType): number {
  // Empty cells always sort last, whichever way the column goes.
  if (a === null || a === "") return b === null || b === "" ? 0 : 1;
  if (b === null || b === "") return -1;
  if (type === "number") {
    const x = typeof a === "number" ? a : Number(a);
    const y = typeof b === "number" ? b : Number(b);
    if (Number.isNaN(x)) return Number.isNaN(y) ? 0 : 1;
    if (Number.isNaN(y)) return -1;
    return x - y;
  }
  return collator.compare(String(a), String(b));
}

/** A sorted copy of `rows` (stable; empty cells last in both directions). `sort` null keeps the order. */
export function sortRows(rows: readonly ResultRowData[], columns: readonly ResultColumn[], sort: SortState | null): ResultRowData[] {
  if (!sort) return [...rows];
  const col = columns.find((c) => c.id === sort.column);
  if (!col) return [...rows];
  const sign = sort.dir === "asc" ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i }))
    .sort((x, y) => {
      const a = x.r[col.id] ?? null;
      const b = y.r[col.id] ?? null;
      const emptyA = a === null || a === "";
      const emptyB = b === null || b === "";
      if (emptyA || emptyB) return compare(a, b, col.type) || x.i - y.i;
      return sign * compare(a, b, col.type) || x.i - y.i;
    })
    .map((e) => e.r);
}

/** The next sort when a header is clicked: ascending, then descending, then the original order. */
export function nextSort(current: SortState | null, column: string): SortState | null {
  if (!current || current.column !== column) return { column, dir: "asc" };
  return current.dir === "asc" ? { column, dir: "desc" } : null;
}

/** A cell as text (CSV, copy, display). */
export function cellText(v: ResultCell | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(Math.round(v * 1000) / 1000);
  return String(v);
}
