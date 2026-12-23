/**
 * The sound as one living thing above the trays. This is the shell's plain
 * version (it shows what plays and what is muted); the stage wave gives it
 * hands.
 */
import { useEffect, useRef } from "react";
import { createBody, REST, type BodyStem, type BodyStemKind } from "@/blocks/looks/body";
import { jamBoard, useJam } from "../store";

const kindOf = (role: string): BodyStemKind => (role === "drums" ? "drums" : role === "bass" ? "bass" : role.includes("vocal") ? "vocals" : role === "music" ? "music" : "other");

export function Body() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const body = createBody(canvas);
    let size = { w: 0, h: 0 };
    const observer = new ResizeObserver(([e]) => {
      size = { w: e!.contentRect.width, h: e!.contentRect.height };
      if (size.w && size.h) body.resize(size.w, size.h, Math.min(2, window.devicePixelRatio || 1));
    });
    observer.observe(canvas);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const hits = new Map<string, { hit: number; was: number }>();
    let frame = 0;
    let time = 0;
    let last = performance.now();
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (!size.w || !canvas.isConnected) return;
      const state = useJam.getState();
      const engine = jamBoard().engine;
      const playing = state.playing && !!engine;
      if (playing && !still.matches) time += Math.min(0.05, (now - last) / 1000);
      last = now;
      const stems: BodyStem[] = state.channels.map((c) => {
        const l = engine?.levels(c.id);
        const level = playing ? Math.min(1, (l?.rms ?? 0) * 3.2) : 0.12;
        const h = hits.get(c.id) ?? { hit: 0, was: 0 };
        h.hit = Math.max(h.hit * 0.86, level - h.was > 0.08 ? 1 : 0);
        h.was = level;
        hits.set(c.id, h);
        const total = (l?.low ?? 0) + (l?.mid ?? 0) + (l?.high ?? 0) + 1e-6;
        const history = engine ? [...engine.history(c.id, 4)].reverse().filter((_, i) => i % 4 === 0).map((v) => Math.min(1, v * 2)) : [];
        const muted = (state.values[`${c.id}/mute`] ?? 0) >= 0.5 || (state.values[`${c.side}/mute`] ?? 0) >= 0.5;
        return { id: c.id, kind: kindOf(c.role), level, hit: playing ? h.hit : 0, bright: ((l?.high ?? 0) * 2 + (l?.mid ?? 0)) / total, pitch: -1, history, muted };
      });
      body.render({ stems, pose: REST, time, beat: engine?.state().beat ?? 0, seed: 7 });
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      body.dispose();
    };
  }, []);
  return <canvas ref={ref} style={{ width: "100%", height: "100%", display: "block" }} role="img" aria-label="The sound as a living thing: one organ for each part that is playing" />;
}
