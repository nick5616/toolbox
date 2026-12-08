/**
 * Small pieces every glam pass file uses (Phase 25): reading the payload and the amount (identity rules), a blit for
 * the identity case, hex colours as uniforms and a target pool.
 */
import { FULLSCREEN_VS, Program, Target } from "../../viz/gl/core";
import type { FrameInput } from "../../viz/layers/registry";
import { PASS_HEAD } from "../../viz/post/pass";
import type { PostContext } from "../../viz/post/registry";
import { parsePayload } from "../payload";
import type { PayloadBase } from "../types";
import { hexToLin, linearToOklab, type Vec3 } from "../math/color";

/** The pass's amount (0..1.5). */
export function amountOf(f: FrameInput): number {
  const a = f.params.amount;
  return typeof a === "number" && Number.isFinite(a) ? Math.max(0, Math.min(1.5, a)) : 1;
}

/** The payload to draw, or null when the pass is an exact identity (no payload, no faces, amount 0). */
export function drawable<P extends PayloadBase>(f: FrameInput): { p: P; amount: number } | null {
  const amount = amountOf(f);
  if (amount <= 0) return null;
  const p = parsePayload<P>(f.params.layer);
  if (!p || p.faces.length === 0) return null;
  return { p, amount };
}

/** The payload's `aspect`, guarded. */
export const aspectOf = (p: PayloadBase): number => (Number.isFinite(p.aspect) && p.aspect > 0 ? p.aspect : 1);

const BLIT = `${PASS_HEAD}void main() { o = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0); }`;

/** Copies the input to the output (the identity of every glam pass). */
export class Blit {
  private prog: Program | null = null;
  constructor(private readonly ctx: PostContext) {}
  draw(input: Target, output: Target): void {
    this.prog ??= new Program(this.ctx.gl, FULLSCREEN_VS, BLIT);
    output.bind();
    this.prog.use().tex("u_src", 0, input.tex).f2("u_res", output.w, output.h);
    this.ctx.fullscreen.draw();
  }
  dispose(): void {
    this.prog?.dispose();
  }
}

/** A scratch target of the output's size, re-made when the size changes. */
export class Scratch {
  private t: Target | null = null;
  constructor(private readonly gl: WebGL2RenderingContext, private readonly scale = 1) {}
  get(w: number, h: number): Target {
    const tw = Math.max(1, Math.round(w * this.scale)), th = Math.max(1, Math.round(h * this.scale));
    if (!this.t) this.t = new Target(this.gl, tw, th, true);
    else this.t.resize(tw, th);
    return this.t;
  }
  dispose(): void {
    this.t?.dispose();
    this.t = null;
  }
}

/** A "#rrggbb" colour as linear sRGB (a missing colour = `fallback`). */
export function linOf(hex: string | undefined, fallback: string): Vec3 {
  return hexToLin(hex ?? fallback);
}
/** A "#rrggbb" colour as OKLab. */
export function okOf(hex: string | undefined, fallback: string): Vec3 {
  return linearToOklab(linOf(hex, fallback));
}

/** A small deterministic hash of a number (the seeds of a face / item). */
export function seedOf(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) {
    h ^= Math.floor(v) & 0xffff;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 9973) / 9973;
}
