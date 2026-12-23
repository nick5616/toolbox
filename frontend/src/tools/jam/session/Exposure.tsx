/** A session's little long exposure: the same drawing as the map, very small. */
import { useEffect, useRef } from "react";
import { drawExposure } from "@/blocks/performance/draw";
import type { Move } from "@/blocks/performance/types";
import type { Jam } from "@/lib/api";
import { readPalette } from "../ui/palette";
import { makeDescribe } from "./describe";

export function Exposure({ session, width = 132, height = 46 }: { session: Jam.SessionInfo; width?: number; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const palette = readPalette(canvas);
    drawExposure(ctx, {
      width,
      height,
      fromMs: 0,
      toMs: Math.max(1, session.lengthMs),
      lengthMs: session.lengthMs,
      peaks: session.peaks ?? [],
      moves: (session.sketch ?? []) as unknown as Move[],
      describe: makeDescribe([], [], 120, palette),
      palette,
      scale: 0.28,
    });
  }, [session, width, height]);
  return <canvas ref={ref} style={{ width, height }} aria-hidden="true" />;
}
