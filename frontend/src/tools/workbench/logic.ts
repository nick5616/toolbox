import { WorkbenchStatus, type WorkbenchCard, type WorkbenchMetric, type WorkbenchPoint, type WorkbenchSession } from "@/lib/api";

// Pure helpers for Workbench (Phase 28 Part B §B2.3).

export const STATUSES: ReadonlyArray<{ value: WorkbenchStatus; label: string }> = [
  { value: WorkbenchStatus.StatusIdea, label: "Idea" },
  { value: WorkbenchStatus.StatusActive, label: "Active" },
  { value: WorkbenchStatus.StatusPaused, label: "Paused" },
  { value: WorkbenchStatus.StatusDone, label: "Done" },
];

export function statusLabel(s: string): string {
  return STATUSES.find((x) => x.value === s)?.label ?? "Active";
}

/** "35 min", "2 h 05 min", "0 min". */
export function formatDuration(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, "0")} min`;
}

/** A running clock: "1:05:09" or "5:09". */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}

const DAY = 86_400_000;

/** "today", "yesterday", "5 days ago", "3 weeks ago", or "never" for 0. */
export function sinceText(at: number, now: number): string {
  if (!at) return "never";
  const days = Math.floor((now - at) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return `${Math.floor(days / 30)} months ago`;
}

/** Orders the wall: running first, then active (fresh before stalled), idea, paused, done. */
export function sortCards(cards: readonly WorkbenchCard[]): WorkbenchCard[] {
  const rank = (c: WorkbenchCard): number => {
    if (c.running) return 0;
    if (c.status === WorkbenchStatus.StatusActive) return c.stalled ? 2 : 1;
    if (c.status === WorkbenchStatus.StatusIdea) return 3;
    if (c.status === WorkbenchStatus.StatusPaused) return 4;
    return 5;
  };
  return [...cards].sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt);
}

export interface Spark {
  /** The polyline's points attribute. */
  line: string;
  /** The filled area's path. */
  area: string;
  /** The last reading, for the lit end dot. */
  last: { x: number; y: number } | null;
}

/** An SVG sparkline in a w × h box (flat lines sit in the middle). */
export function sparkline(values: readonly number[], w: number, h: number, pad = 3): Spark {
  if (values.length === 0) return { line: "", area: "", last: null };
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo;
  const n = values.length;
  const pts = values.map((v, i) => {
    const x = n === 1 ? w / 2 : pad + (i * (w - 2 * pad)) / (n - 1);
    const y = span === 0 ? h / 2 : h - pad - ((v - lo) * (h - 2 * pad)) / span;
    return { x: round(x), y: round(y) };
  });
  const line = pts.map((p) => `${p.x},${p.y}`).join(" ");
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  const area = `M${first.x},${h} L${pts.map((p) => `${p.x},${p.y}`).join(" L")} L${last.x},${h} Z`;
  return { line, area, last };
}

const round = (n: number) => Math.round(n * 100) / 100;

export interface MetricStats {
  latest: number | null;
  change: number | null; // latest - the reading before it
  min: number | null;
  max: number | null;
}

export function metricStats(points: readonly WorkbenchPoint[]): MetricStats {
  if (points.length === 0) return { latest: null, change: null, min: null, max: null };
  const vals = points.map((p) => p.value);
  const latest = vals[vals.length - 1]!;
  return {
    latest,
    change: vals.length > 1 ? latest - vals[vals.length - 2]! : null,
    min: Math.min(...vals),
    max: Math.max(...vals),
  };
}

/** A number without float noise: 0.1 + 0.2 → "0.3", 1200 → "1,200". */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "–";
  const r = Math.round(n * 1000) / 1000;
  return r.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

export function metricText(m: Pick<WorkbenchMetric, "unit">, v: number): string {
  return m.unit ? `${formatNumber(v)} ${m.unit}` : formatNumber(v);
}

/** Parses what a person types for a reading ("1,250.5", " 90 "). null = not a number. */
export function parseReading(text: string): number | null {
  const t = text.trim().replace(/,/g, "");
  if (t === "" || !/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** The session's accrued time at `now` (a Focus session counts up to its planned end). */
export function sessionMs(s: Pick<WorkbenchSession, "startedAt" | "endedAt">, now: number): number {
  return Math.max(0, Math.min(s.endedAt, now) - s.startedAt);
}

export function sessionRunning(s: Pick<WorkbenchSession, "endedAt">, now: number): boolean {
  return s.endedAt > now;
}

export const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p;

const PICTURE_RE = /\.(jpe?g|png|webp|gif|bmp|tiff?|heic|heif)$/i;
export const isPicture = (p: string): boolean => PICTURE_RE.test(p);

/** "Dec 13, 14:05" for a timestamp. */
export function dateTimeText(at: number): string {
  if (!at) return "";
  return new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function dateText(at: number): string {
  if (!at) return "";
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
