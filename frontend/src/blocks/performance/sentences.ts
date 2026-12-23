/** Each move as a sentence a person can read, or hear read out. */
import { barAt } from "./path";
import type { ControlInfo, Describe, Move, TempoPoint, Version } from "./types";

export const secs = (ms: number): string => {
  const s = ms / 1000;
  return s >= 10 ? `${s.toFixed(1)} s` : `${s.toFixed(s < 1 ? 2 : 1)} s`;
};

const at = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

export function moveName(c: ControlInfo): string {
  const s = c.target ? `${c.target} ${c.label}` : c.label;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function sentence(m: Move, c: ControlInfo, tempo: readonly TempoPoint[]): string {
  const when = `${at(m.startMs)} (bar ${barAt(tempo, m.startMs)})`;
  const who = c.target || "Everything";
  let s: string;
  switch (c.kind) {
    case "switch": {
      if (Math.abs(m.to - c.neutral) < 1e-9) {
        s = `${moveName(c)} let go at ${when}`;
        break;
      }
      const verb = c.label === "mute" ? "muted" : c.label === "solo" ? "soloed" : `${c.label} ${c.format(m.to)}`;
      s = `${who} ${verb} for ${secs(m.durationMs)}, from ${when}`;
      break;
    }
    case "jump":
      s = c.label === "jump" ? `${who} jumped from ${c.format(m.from)} to ${c.format(m.to)} at ${when}` : `${moveName(c)} at ${when}`;
      break;
    case "step":
      s = c.label === "play" ? `${m.to >= 0.5 ? "Played" : "Stopped"} at ${when}` : `${moveName(c)} ${c.format(m.to)} at ${when}`;
      break;
    default:
      s =
        m.durationMs < 20
          ? `${moveName(c)}, ${c.format(m.from)} to ${c.format(m.to)} at once, at ${when}`
          : `${moveName(c)}, ${c.format(m.from)} to ${c.format(m.to)} over ${secs(m.durationMs)}, from ${when}`;
  }
  return m.off ? `${s}. Turned off` : s;
}

/** The map as a text file. */
export function mapText(name: string, v: Version, describe: Describe, tempo: readonly TempoPoint[]): string {
  const lines = [name, v.name, ""];
  for (const m of [...v.moves].sort((a, b) => a.startMs - b.startMs)) {
    const c = describe(m.target, m.control);
    if (c.hidden || (m.control === "play" && m.startMs < 20)) continue;
    lines.push(`${sentence(m, c, tempo)}${m.layer ? ` [pass ${m.layer + 1}]` : ""}`);
  }
  if (v.cuts.length) {
    lines.push("", "Cut out:");
    for (const k of v.cuts) lines.push(`  ${at(k.startMs)} to ${at(k.endMs)}`);
  }
  return `${lines.join("\n")}\n`;
}
