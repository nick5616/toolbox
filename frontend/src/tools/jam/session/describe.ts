/** How a session's moves are named, coloured and written. */
import type { ControlInfo, Describe } from "@/blocks/performance/types";
import type { Jam } from "@/lib/api";
import { control, format, toReal, type ControlDef } from "../controls";
import { colorFor, type JamPalette } from "../ui/palette";

export interface LaneName {
  id: string;
  name: string;
  side: string;
}

const roleOf = (name: string): string => {
  const n = name.toLowerCase();
  if (/drum|beat|perc|kit/.test(n)) return "drums";
  if (/bass|808/.test(n)) return "bass";
  if (/vocal|voice|vox|acapella/.test(n)) return "lead-vocal";
  if (/other|music|inst/.test(n)) return "music";
  return "";
};

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function makeDescribe(lanes: readonly LaneName[], controls: readonly Jam.Control[], bpm: number, palette: JamPalette): Describe {
  const table = new Map(controls.map((c) => [`${c.target}/${c.id}`, c]));
  const cache = new Map<string, ControlInfo>();
  return (target, id) => {
    const key = `${target}/${id}`;
    let info = cache.get(key);
    if (info) return info;
    const c = table.get(key);
    const def: ControlDef = control(id) ?? { id, label: id, on: [], kind: "jump", family: "space", min: c?.min ?? 0, max: c?.max ?? 1, neutral: 0, unit: "%", tip: "" };
    const lane = lanes.findIndex((l) => l.id === target);
    const name = target === "master" ? "" : target === "a" ? "Side A" : target === "b" ? "Side B" : title(lanes[lane]?.name ?? target);
    const color = target === "master" ? palette.all : target === "a" ? palette.sideA : target === "b" ? palette.sideB : colorFor(palette, roleOf(lanes[lane]?.name ?? ""), lane);
    const neutral = c ? c.neutral : def.neutral;
    const say = (n: number) => {
      const v = toReal(def, n);
      if (def.id === "loop") return v > 0 ? `${Number(((v * bpm) / 240).toFixed(2))} bar loop` : "no loop";
      if (def.id === "jump") return `${v.toFixed(1)} s of the song`;
      return format(def, v);
    };
    info = { target: name, label: def.label, kind: def.kind, family: def.family, format: say, neutral: (neutral - def.min) / (def.max - def.min), color, hidden: c?.hidden ?? def.hidden };
    cache.set(key, info);
    return info;
  };
}
