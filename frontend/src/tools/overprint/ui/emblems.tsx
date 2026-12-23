/** Each angle's little print: two inks, one idea. Drawn here, never a picture. */
import type { ReactNode } from "react";

const A = "var(--em-a, #ff4394)";
const B = "var(--em-b, #009ba2)";
const bar = (x: number, y: number, w: number, h: number, fill: string, key?: string) => <rect key={key ?? `${x}-${y}-${fill}`} x={x} y={y} width={w} height={h} fill={fill} />;
const dot = (cx: number, cy: number, r: number, fill: string) => <circle key={`${cx}-${cy}-${r}`} cx={cx} cy={cy} r={r} fill={fill} />;
const stroke = (d: string, color: string, w = 4) => <path key={d} d={d} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" />;

const ART: Record<string, ReactNode> = {
  // straight over: one square printed on another
  "": [bar(8, 8, 24, 24, A), bar(16, 16, 24, 24, B)],
  "basslines-side": [stroke("M6 34 Q14 22 22 34 T38 34 T46 30", B, 7), dot(30, 15, 8, A)],
  "between-the-words": [bar(6, 8, 10, 32, A), bar(32, 8, 10, 32, A), bar(14, 16, 20, 16, B)],
  "twenty-years-later": [dot(24, 24, 17, B), stroke("M24 13 V24 L33 31", A, 5)],
  "never-gets-there": [stroke("M6 40 L22 24 L28 28 L34 16", B), stroke("M38 8 L38 8", A, 9), stroke("M28 8 H42 V22", A, 3)],
  "one-word": [dot(24, 24, 18, A), bar(21, 12, 6, 24, B)],
  "the-other-person": [dot(17, 24, 13, A), dot(31, 24, 13, B)],
  "next-door": [bar(8, 8, 14, 34, A), bar(26, 8, 14, 34, B), dot(19, 27, 2, B), bar(22, 8, 4, 34, "var(--op-paper)")],
  speedrun: [stroke("M8 10 L22 24 L8 38", A, 6), stroke("M24 10 L38 24 L24 38", B, 6)],
  voicemail: [dot(13, 28, 9, A), dot(35, 28, 9, A), bar(13, 33, 22, 5, A), bar(20, 8, 8, 12, B)],
  "last-one-standing": [bar(6, 30, 7, 12, B), bar(16, 22, 7, 20, B), bar(26, 8, 7, 34, A), bar(36, 36, 7, 6, B)],
  "stuck-record": [dot(24, 24, 18, B), dot(24, 24, 7, A), stroke("M24 24 L40 10", A, 3), stroke("M14 13 Q24 7 34 13", "var(--op-paper)", 2)],
  "walking-backwards": [stroke("M40 16 H14 M14 16 l8 -8 M14 16 l8 8", A), stroke("M8 34 H34 M8 34 l8 -8 M8 34 l8 8", B)],
  thrown: [dot(12, 36, 7, A), stroke("M18 30 Q30 6 40 22", B, 3), dot(40, 26, 4, A), dot(42, 38, 2.5, A)],
  lighthouse: [bar(19, 16, 10, 28, B), dot(24, 12, 6, A), stroke("M14 10 L4 6 M34 10 L44 6 M14 16 L6 20 M34 16 L42 20", A, 2.5)],
};

export function Emblem({ angle }: { angle: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden style={{ mixBlendMode: "multiply" }}>
      {ART[angle] ?? ART[""]}
    </svg>
  );
}
