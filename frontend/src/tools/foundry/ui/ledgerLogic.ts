/** Pure helpers of the Ledger screen (SPEC §10.3). */
import type { FoundryLedgerQuery, FoundryLedgerRow, FoundryPlaybookVersion } from "@/lib/api";

export type LedgerRange = "today" | "7d" | "30d" | "all";
export const RANGES: ReadonlyArray<{ value: LedgerRange; label: string }> = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "all", label: "All" },
];

export type LedgerGroup = "day" | "project" | "model" | "kind" | "playbook" | "size" | "item";
export const GROUPS: ReadonlyArray<{ value: LedgerGroup; label: string }> = [
  { value: "day", label: "Day" },
  { value: "project", label: "Project" },
  { value: "model", label: "Model" },
  { value: "kind", label: "Run kind" },
  { value: "playbook", label: "Playbook version" },
  { value: "size", label: "Size" },
  { value: "item", label: "Item" },
];

/** Fewer done items than this and a median means little. */
export const MIN_ITEMS = 5;

export const SIZE_ORDER = ["xs", "s", "m", "l", "xl"] as const;

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Local calendar days back from today's start (DST-safe: it steps by calendar day). */
export function daysAgo(now: number, days: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days).getTime();
}

export function rangeFrom(range: LedgerRange, now: number): number {
  switch (range) {
    case "today":
      return startOfDay(now);
    case "7d":
      return daysAgo(now, 6);
    case "30d":
      return daysAgo(now, 29);
    case "all":
      return 0;
  }
}

export function queryFor(range: LedgerRange, groupBy: LedgerGroup | string, now: number, projectId = ""): FoundryLedgerQuery {
  return { from: rangeFrom(range, now), to: 0, groupBy, projectId };
}

export const WEEKS = 12;

/** The chart's query: whole days for the last WEEKS weeks. */
export function chartQuery(now: number): FoundryLedgerQuery {
  return { from: daysAgo(now, WEEKS * 7 - 1), to: 0, groupBy: "day", projectId: "" };
}

/** A day row's local date (its key is YYYY-MM-DD; else the label or key is parsed as a date). */
export function rowDay(r: Pick<FoundryLedgerRow, "key" | "label">): number | null {
  for (const s of [r.key, r.label]) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
    const t = Date.parse(s);
    if (Number.isFinite(t) && /\d{4}/.test(s)) return startOfDay(t);
  }
  return null;
}

/** Monday of the local week containing ms. */
export function weekStart(ms: number): number {
  const d = new Date(startOfDay(ms));
  const back = (d.getDay() + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}

export interface WeekPoint {
  start: number;
  label: string; // "Dec 8"
  usd: number;
  items: number;
  /** Cost per feature done that week; null when none were done. */
  perFeature: number | null;
}

const monthDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** The last `weeks` weeks (oldest first), empty ones included, from day rows. */
export function weeklySeries(rows: readonly FoundryLedgerRow[], now: number, weeks = WEEKS): WeekPoint[] {
  const thisWeek = weekStart(now);
  const starts: number[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(thisWeek);
    starts.push(new Date(d.getFullYear(), d.getMonth(), d.getDate() - i * 7).getTime());
  }
  const byStart = new Map<number, WeekPoint>(starts.map((s) => [s, { start: s, label: monthDay(s), usd: 0, items: 0, perFeature: null }]));
  for (const r of rows) {
    const day = rowDay(r);
    if (day === null) continue;
    const p = byStart.get(weekStart(day));
    if (!p) continue;
    p.usd += r.cost.usd;
    p.items += r.items;
  }
  const out = [...byStart.values()];
  for (const p of out) p.perFeature = p.items > 0 ? p.usd / p.items : null;
  return out;
}

/** Features done in the 7 days ending today, from day rows. */
export function doneThisWeek(rows: readonly FoundryLedgerRow[], now: number): number {
  const from = daysAgo(now, 6);
  let n = 0;
  for (const r of rows) {
    const day = rowDay(r);
    if (day !== null && day >= from) n += r.items;
  }
  return n;
}

export function firstPassRate(r: Pick<FoundryLedgerRow, "items" | "firstPass">): number | null {
  return r.items > 0 ? r.firstPass / r.items : null;
}

export function perItem(total: number, r: Pick<FoundryLedgerRow, "items">): number | null {
  return r.items > 0 ? total / r.items : null;
}

export function pct(v: number | null): string {
  return v === null ? "–" : `${Math.round(v * 100)}%`;
}

/** Size rows in xs..xl order, unknown sizes last. */
export function sortSizes(rows: readonly FoundryLedgerRow[]): FoundryLedgerRow[] {
  const rank = (r: FoundryLedgerRow) => {
    const i = SIZE_ORDER.indexOf(r.key.toLowerCase() as (typeof SIZE_ORDER)[number]);
    return i < 0 ? SIZE_ORDER.length : i;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

export function sizeLabel(r: Pick<FoundryLedgerRow, "key" | "label">): string {
  return (r.key || r.label).toUpperCase();
}

/** A version's short name: "3fa9c21 · edited spec.md". */
export function versionName(v: Pick<FoundryPlaybookVersion, "hash" | "note">): string {
  return v.note ? `${v.hash.slice(0, 7)} · ${v.note}` : v.hash.slice(0, 7);
}

/** The playbook row for a version (rows are keyed by the version hash, or its short form). */
export function rowForVersion(rows: readonly FoundryLedgerRow[], hash: string): FoundryLedgerRow | undefined {
  const short = hash.slice(0, 7);
  return rows.find((r) => r.key === hash) ?? rows.find((r) => r.key !== "" && (hash.startsWith(r.key) || r.key.startsWith(short))) ?? rows.find((r) => r.label === hash || r.label.startsWith(short));
}

export const tooFew = (r: Pick<FoundryLedgerRow, "items"> | undefined): boolean => !r || r.items < MIN_ITEMS;
