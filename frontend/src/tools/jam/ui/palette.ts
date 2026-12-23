/** Canvas needs real colours: the tokens, read off the tool's root. */
import type { Palette } from "@/blocks/performance/draw";

export interface JamPalette extends Palette {
  voice: string;
  drums: string;
  bass: string;
  music: string;
  other: string;
  more: string;
  all: string;
  sideA: string;
  sideB: string;
}

const FALLBACK = "#888";

export function readPalette(el: Element | null): JamPalette {
  const css = el ? getComputedStyle(el) : null;
  const v = (name: string) => css?.getPropertyValue(name).trim() || FALLBACK;
  return {
    ground: v("--jam-ground"),
    groundDeep: v("--jam-ground-deep"),
    cloud: v("--jam-cloud"),
    rule: v("--jam-rule"),
    ink: v("--jam-ink"),
    voice: v("--jam-voice"),
    drums: v("--jam-drums"),
    bass: v("--jam-bass"),
    music: v("--jam-music"),
    other: v("--jam-other"),
    more: v("--jam-more"),
    all: v("--jam-all"),
    sideA: v("--jam-side-a"),
    sideB: v("--jam-side-b"),
  };
}

export function colorFor(p: JamPalette, role: string, index: number): string {
  if (role === "drums") return p.drums;
  if (role === "bass") return p.bass;
  if (role.includes("vocal")) return p.voice;
  if (role === "music" || role === "instrumental") return index > 3 ? p.more : p.music;
  return index % 2 ? p.more : p.other;
}

export const colorVar = (role: string): string =>
  role === "drums" ? "var(--jam-drums)" : role === "bass" ? "var(--jam-bass)" : role.includes("vocal") ? "var(--jam-voice)" : role === "music" ? "var(--jam-music)" : "var(--jam-other)";
