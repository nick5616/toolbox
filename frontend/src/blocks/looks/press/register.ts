/**
 * The register view: two songs' hits in two inks on one strip of beats. While
 * the second is `offsetMs` late it prints as a double image; at zero the two
 * land on each other and turn the third colour.
 */
import { clamp, rgba } from "../common/rand";
import { inkAt, PAPER } from "./inks";
import { PITCH } from "./renderer";

export interface RegisterInput {
  /** Hits of each song in ms from the same downbeat, with strengths 0..1. */
  a: { ms: number; strength: number }[];
  b: { ms: number; strength: number }[];
  inkA: number;
  inkB: number;
  /** How late B currently is. 0 = in register. */
  offsetMs: number;
  fromMs: number;
  toMs: number;
  beatMs: number;
}

/** Within this, the plates count as registered. */
export const SNAP_MS = 6;

export const inRegister = (offsetMs: number): boolean => Math.abs(offsetMs) <= SNAP_MS;

export function drawRegister(g: CanvasRenderingContext2D, w: number, h: number, input: RegisterInput): void {
  const { fromMs, toMs, beatMs } = input;
  const xOf = (ms: number) => ((ms - fromMs) / (toMs - fromMs)) * w;
  const offset = inRegister(input.offsetMs) ? 0 : input.offsetMs;
  g.save();
  g.fillStyle = rgba(PAPER, 1);
  g.fillRect(0, 0, w, h);
  // the beat, in pencil
  g.strokeStyle = "rgba(60,56,66,.28)";
  g.lineWidth = 1;
  for (let i = Math.floor(fromMs / beatMs); i <= toMs / beatMs; i++) {
    const x = Math.round(xOf(i * beatMs)) + 0.5;
    g.beginPath();
    g.moveTo(x, i % 4 === 0 ? 0 : h * 0.08);
    g.lineTo(x, i % 4 === 0 ? h : h * 0.92);
    g.stroke();
  }
  g.globalCompositeOperation = "multiply";
  const pitch = Math.max(4, PITCH * Math.max(600, w) * 0.9);
  const plate = (hits: RegisterInput["a"], ink: number, shift: number, angle: number) => {
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    g.fillStyle = rgba(inkAt(ink).rgb, 0.92);
    g.beginPath();
    for (const hit of hits) {
      const x = xOf(hit.ms + shift);
      const half = clamp(hit.strength) * h * 0.38;
      const wide = ((beatMs / 4) / (toMs - fromMs)) * w * 0.8;
      if (x + wide < 0 || x > w) continue;
      // screen dots inside each hit's flame shape: hard attack, soft tail
      const cx = x + wide / 2;
      const reach = Math.ceil(Math.hypot(wide, half * 2) / pitch / 2) + 1;
      for (let u = -reach; u <= reach; u++) {
        for (let v = -reach; v <= reach; v++) {
          const dx = (u * ca - v * sa) * pitch;
          const dy = (u * sa + v * ca) * pitch;
          const t = (cx + dx - x) / wide;
          if (t < 0 || t > 1) continue;
          const room = half * Math.pow(1 - t, 0.7);
          if (Math.abs(dy) > room) continue;
          const r = pitch * 0.68 * Math.sqrt(clamp((1 - t * 0.7) * (1 - (Math.abs(dy) / (room + 1)) * 0.5)));
          g.moveTo(cx + dx + r, h / 2 + dy);
          g.arc(cx + dx, h / 2 + dy, r, 0, Math.PI * 2);
        }
      }
    }
    g.fill();
  };
  plate(input.a, input.inkA, 0, 0.26);
  plate(input.b, input.inkB, offset, offset === 0 ? 0.26 : 1.31);
  g.restore();
}
