/**
 * How loud a track comes out along a print, and the colour that says so: full
 * ink at full level, paling to grey as it is turned down, ducked, faded or
 * silenced. The engine's `Press.Loud` is used when it is there.
 */
import type { Block, Print } from "../model";

export interface Heard {
  print: Print;
  loud?: readonly { source: string; step: number; v: readonly number[] }[] | null | undefined;
  quiet?: readonly { source: string; bar: number; bars: number }[] | undefined;
  solo: readonly string[];
}

interface Index {
  loud: Map<string, { step: number; v: readonly number[] }>;
  blocks: Map<string, Block[]>;
  /** What a track at full level measures on this print: blocks leave the mix some room. */
  full: number;
}
const indexes = new WeakMap<Heard, Index>();
function indexOf(h: Heard): Index {
  let x = indexes.get(h);
  if (!x) {
    const heard = (h.loud ?? []).flatMap((l) => l.v.filter((v) => v > 0.02)).sort((a, b) => a - b);
    x = { loud: new Map((h.loud ?? []).map((l) => [l.source, l])), blocks: new Map(), full: heard[Math.floor(heard.length * 0.7)] || 1 };
    for (const b of h.print.blocks) {
      const list = x.blocks.get(b.source);
      if (list) list.push(b);
      else x.blocks.set(b.source, [b]);
    }
    indexes.set(h, x);
  }
  return x;
}

const amp = (db: number) => 10 ** (db / 20);

/** The gain `source` has at print bar `bar`: 1 = full level on this print, 0 = silent. */
export function loudAt(press: Heard, source: string, bar: number): number {
  if (press.solo.length && !press.solo.includes(source)) return 0;
  const x = indexOf(press);
  const l = x.loud.get(source);
  if (l && l.step > 0) return Math.min(1, (l.v[Math.floor(bar / l.step)] ?? 0) / x.full);
  // the stand-in: what the sheet itself says
  const b = x.blocks.get(source)?.find((q) => bar >= q.bar && bar < q.bar + q.bars);
  if (!b || b.muted) return 0;
  if (press.quiet?.some((q) => q.source === source && bar >= q.bar && bar < q.bar + q.bars)) return 0;
  let g = amp(b.gainDb + (press.print.mix.find((m) => m.source === source)?.gainDb ?? 0));
  const into = bar - b.bar;
  if (b.fadeIn > 0 && into < b.fadeIn) g *= into / b.fadeIn;
  const left = b.bar + b.bars - bar;
  if (b.fadeOut > 0 && left < b.fadeOut) g *= left / b.fadeOut;
  return g;
}

export const STEPS = 16;
/** 0 = silent, 1..STEPS = from barely there to full. */
export const stepOf = (gain: number): number => (gain <= 0.004 ? 0 : Math.max(1, Math.min(STEPS, Math.round(STEPS * (1 + (20 * Math.log10(gain)) / 30)))));

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const PALE = [176, 171, 160];
const ramps = new Map<string, string[]>();
/** The ink from grey (index 1) to itself (index STEPS): saturation and lightness together. */
export function ramp(ink: string): string[] {
  let r = ramps.get(ink);
  if (!r) {
    const to = rgb(ink);
    r = Array.from({ length: STEPS + 1 }, (_, i) => {
      const t = (Math.max(0, i - 1) / (STEPS - 1)) ** 1.25;
      return `rgb(${PALE.map((v, c) => Math.round(v + (to[c]! - v) * t)).join(",")})`;
    });
    ramps.set(ink, r);
  }
  return r;
}

export type SectionKind = "intro" | "verse" | "chorus" | "build" | "drop" | "break" | "outro" | "other";
export const KINDS: { id: SectionKind; label: string; tint: string }[] = [
  { id: "intro", label: "Intro", tint: "#2d5fc4" },
  { id: "verse", label: "Verse", tint: "#009ba2" },
  { id: "chorus", label: "Chorus", tint: "#ff4394" },
  { id: "build", label: "Build", tint: "#ff7426" },
  { id: "drop", label: "Drop", tint: "#f2503f" },
  { id: "break", label: "Break", tint: "#8d5fc0" },
  { id: "outro", label: "Outro", tint: "#5d5668" },
  { id: "other", label: "Other", tint: "#c99a62" },
];
export function kindOfSection(name: string): SectionKind {
  const n = name.toLowerCase();
  if (/chorus|hook|lift|everybody|peak/.test(n)) return "chorus";
  if (/verse/.test(n)) return "verse";
  if (/build|rise/.test(n)) return "build";
  if (/drop/.test(n)) return "drop";
  if (/break|breath|bridge/.test(n)) return "break";
  if (/intro|open/.test(n)) return "intro";
  if (/outro|end|close/.test(n)) return "outro";
  return "other";
}
export const tintOf = (name: string): string => KINDS.find((k) => k.id === kindOfSection(name))!.tint;

/** Every section's colour down the whole bed as one painting; a chorus is stronger. */
export function washOf(sections: readonly { name: string; bar: number; bars: number }[], px: number): string {
  const stops = [...sections]
    .sort((a, b) => a.bar - b.bar)
    .map((s) => {
      const c = `${tintOf(s.name)}${kindOfSection(s.name) === "chorus" ? "30" : "17"}`;
      const [a, z] = [s.bar * px, (s.bar + s.bars) * px];
      return `transparent ${a}px, ${tintOf(s.name)}b0 ${a}px ${a + 1.5}px, ${c} ${a + 1.5}px ${z}px, transparent ${z}px`;
    });
  // it starts where the lanes do, past the heads
  return stops.length ? `linear-gradient(90deg, ${stops.join(", ")}) var(--head) 0 / ${Math.ceil(Math.max(...sections.map((s) => s.bar + s.bars)) * px)}px 100% no-repeat` : "none";
}
