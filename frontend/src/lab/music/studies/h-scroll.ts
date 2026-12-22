/** Horizon A, "Handscroll": the whole song as one painting you push into shape with your hand. */
import { createInk, type InkScene } from "@/blocks/looks/ink";
import { clamp } from "@/blocks/looks/common/rand";
import { inkScene } from "../adapt";
import { barOfTime, timeOfBar, type StemKind } from "../song";
import { at, fillCanvas, type StudyDef } from "../study";

const STEM: Record<string, StemKind> = { shine: "other", other: "other", bass: "bass", drums: "drums", vocals: "vocals" };

export const hScroll: StudyDef = {
  id: "h-scroll",
  tool: "horizon",
  name: "Handscroll",
  hint: "Pull a mountain up or down. Wheel to come closer, drag the sky to travel, tap to walk from there.",
  room: "light",
  mount(box, { song, player, reduced }) {
    const q = new URLSearchParams(location.search);
    const { canvas, size } = fillCanvas(box, "The song as a landscape scroll");
    const ink = createInk(canvas, { reducedMotion: reduced });
    let scene: InkScene = inkScene(song);
    let from = Number(q.get("from") ?? -0.5);
    let to = Number(q.get("to") ?? song.bars + 0.5);
    let hover: string | undefined;
    let cursor = barOfTime(song, player.time());
    let drag: { x: number; y: number; from: number; to: number; part: string | null; bar: number; base: ArrayLike<number> | null; moved: boolean } | null = null;
    // what the hand has done to each stem, per bar, as a gain the player follows
    const hand = new Map<StemKind, Float32Array>();
    ink.setScene(scene);
    const push = (part: string, bar: number, amount: number, base: ArrayLike<number>) => {
      scene = {
        ...scene,
        parts: scene.parts.map((p) => {
          if (p.id !== part) return p;
          const energy = Float32Array.from(base, (v, i) => {
            const d = (i / p.perBar - bar) / 6;
            return clamp(v * (1 + amount * Math.exp(-d * d * 2.5)), 0, 1.15);
          });
          return { ...p, energy };
        }),
      };
      const kind = STEM[part]!;
      const g = hand.get(kind) ?? new Float32Array(song.bars).fill(1);
      for (let b = 0; b < song.bars; b++) g[b] = clamp(1 + amount * Math.exp(-(((b - bar) / 6) ** 2) * 2.5), 0, 1.8);
      hand.set(kind, g);
      ink.setScene(scene);
    };
    canvas.onwheel = (e) => {
      e.preventDefault();
      const bar = ink.barAt(at(canvas, e).x);
      const span = clamp((to - from) * Math.exp(e.deltaY * 0.0015), 8, song.bars + 1);
      from = bar - ((bar - from) / (to - from)) * span;
      to = from + span;
    };
    canvas.onpointerdown = (e) => {
      const p = at(canvas, e);
      const h = ink.hit(p.x, p.y);
      const part = h.kind === "part" ? h.part : null;
      drag = { x: p.x, y: p.y, from, to, part, bar: h.bar, base: scene.parts.find((x) => x.id === part)?.energy ?? null, moved: false };
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      const p = at(canvas, e);
      if (drag) {
        if (Math.hypot(p.x - drag.x, p.y - drag.y) > 4) drag.moved = true;
        if (!drag.moved) return;
        if (drag.part && drag.base) push(drag.part, drag.bar, (drag.y - p.y) / 130, drag.base);
        else {
          const d = ((p.x - drag.x) / size().w) * (drag.to - drag.from);
          from = drag.from - d;
          to = drag.to - d;
        }
        return;
      }
      const h = ink.hit(p.x, p.y);
      hover = h.kind === "part" ? h.part : undefined;
      canvas.style.cursor = hover ? "ns-resize" : "grab";
      canvas.title = hover ? `${scene.parts.find((x) => x.id === hover)?.name}, bar ${Math.floor(h.bar) + 1}` : "";
    };
    canvas.onpointerup = () => {
      if (drag && !drag.moved) {
        player.seek(timeOfBar(song, Math.floor(drag.bar)));
        player.play();
      }
      drag = null;
    };
    canvas.onkeydown = (e) => {
      const step = e.shiftKey ? 8 : 1;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") player.seek(player.time() + (e.key === "ArrowRight" ? 1 : -1) * step * (240 / song.bpm));
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && hover) push(hover, cursor, e.key === "ArrowUp" ? 0.3 : -0.3, scene.parts.find((x) => x.id === hover)!.energy);
    };
    return {
      resize() {
        const s = size();
        ink.resize(s.w, s.h, s.dpr);
      },
      frame(_dt, time) {
        cursor = barOfTime(song, player.time());
        for (const [kind, g] of hand) player.gain(kind, g[Math.max(0, Math.min(song.bars - 1, Math.floor(cursor)))] ?? 1);
        // walking off the edge of a close view turns the page
        if (player.playing && !drag && to - from < song.bars && (cursor > to - (to - from) * 0.12 || cursor < from)) {
          const span = to - from;
          from += (cursor - span * 0.2 - from) * 0.06;
          to = from + span;
        }
        ink.setView({ from, to });
        ink.render({ playhead: cursor, time, hover });
      },
      dispose: () => ink.dispose(),
    };
  },
};
