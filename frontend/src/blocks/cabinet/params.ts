/** Real values ↔ the 0..1 a knob turns, and how a value is written and read. */
import type { ParamDef } from "../live-audio/types";

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export const isStepped = (p: ParamDef): boolean => p.scale === "int" || p.scale === "choice" || p.scale === "toggle";

export function clampParam(p: ParamDef, v: number): number {
  if (!Number.isFinite(v)) return p.def;
  const c = clamp(v, p.min, p.max);
  return isStepped(p) ? Math.round(c) : c;
}

export function toNorm(p: ParamDef, v: number): number {
  const c = clamp(v, p.min, p.max);
  if (p.scale === "log" && p.min > 0) return Math.log(c / p.min) / Math.log(p.max / p.min);
  return p.max === p.min ? 0 : (c - p.min) / (p.max - p.min);
}

export function fromNorm(p: ParamDef, n: number): number {
  const c = clamp(n, 0, 1);
  if (p.scale === "log" && p.min > 0) return p.min * (p.max / p.min) ** c;
  return clampParam(p, p.min + (p.max - p.min) * c);
}

export function formatParam(p: ParamDef, v: number): string {
  if (p.scale === "choice") return p.choices?.[Math.round(v - p.min)] ?? String(Math.round(v));
  if (p.scale === "toggle") return v > 0.5 ? "On" : "Off";
  if (p.unit === "Hz") return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} kHz` : `${Math.round(v)} Hz`;
  if (p.scale === "int") return String(Math.round(v));
  if (p.min === 0 && p.max === 1) return String(Math.round(v * 100));
  return `${Math.round(v * 100) / 100}${p.unit ? ` ${p.unit}` : ""}`;
}

/** What someone typed, as a real value (null = not a number). Percent-style knobs take 0..100. */
export function parseParam(p: ParamDef, text: string): number | null {
  const t = text.trim().toLowerCase();
  if (p.scale === "choice") {
    const i = p.choices?.findIndex((c) => c.toLowerCase().startsWith(t)) ?? -1;
    if (t && i >= 0) return p.min + i;
  }
  const m = /^(-?\d*[.,]?\d+)\s*(k?)/.exec(t);
  if (!m) return null;
  let v = Number(m[1]!.replace(",", "."));
  if (m[2] === "k") v *= 1000;
  else if (p.unit === "Hz" && t.includes("khz")) v *= 1000;
  if (!Number.isFinite(v)) return null;
  if (!isStepped(p) && p.min === 0 && p.max === 1) v /= 100;
  return clampParam(p, v);
}

export function defaultsOf(params: readonly ParamDef[]): Record<string, number> {
  return Object.fromEntries(params.map((p) => [p.id, p.def]));
}

/** Defaults, then what's given, each kept inside its range. */
export function fullParams(params: readonly ParamDef[], given: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(params.map((p) => [p.id, clampParam(p, given[p.id] ?? p.def)]));
}
