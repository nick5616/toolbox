/** The ink renderer's study page, on generated (or loaded) data: every stage, pin, ghost, plot, path. */
import { createInk, renderInkStill, type InkScene, type InkStage } from "@/blocks/looks/ink";
import { inkScene } from "../adapt";
import { barOfTime, timeOfBar, demoSong } from "../song";
import { at, fillCanvas, type StudyDef } from "../study";

const STAGES: InkStage[] = ["seed", "sprout", "bud", "bloom", "overgrown", "gone-to-seed", "pressed", "roots"];

export function variant(base: InkScene, which: string): InkScene {
  const range = base.parts.find((p) => p.role === "range")!;
  if (which === "stages") {
    const span = base.bars / STAGES.length;
    return { ...base, ghosts: [], pin: undefined, parts: [range], blocks: STAGES.map((stage, i) => ({ id: stage, part: range.id, bar: i * span, bars: span - 0.6, stage })) };
  }
  if (which === "tiny") return { ...base, bars: 4, parts: [range], blocks: [], pin: undefined };
  if (which === "empty") return { ...base, parts: [], blocks: [], pin: undefined, horizon: [{ bar: 4, height: 0.2 }, { bar: 20, height: 0.45 }, { bar: 34, height: 0.3 }, { bar: 50, height: 0.8 }, { bar: 68, height: 0.15 }] };
  if (which === "flat") return { ...base, parts: base.parts.map((p) => ({ ...p, energy: Array.from(p.energy, () => 0.6), density: Array.from(p.density, () => 0.5) })) };
  if (which === "dense") {
    const extra = [2, 6, 4, 7].map((pigment, i) => {
      const s = demoSong(`layer ${i}`, i + 2).stems[i % 3 === 2 ? 1 : 0]!;
      return { ...s, id: `x${i}`, pigment, role: (i === 3 ? "mist" : "range") as "range" | "mist" };
    });
    const hits = (id: string, role: "birds" | "stones", step: number) => ({ ...range, id, role, hits: Array.from({ length: 9 }, (_, i) => ({ bar: 3 + i * step + (i % 3), strength: 0.3 + ((i * 7) % 10) / 14 })) });
    return { ...base, parts: [...base.parts, ...extra, hits("birds", "birds", 7.3), hits("stones", "stones", 8.1)] };
  }
  if (which === "extras") {
    return {
      ...base,
      parts: base.parts,
      blocks: [{ id: "new", part: range.id, bar: 0, bars: 40, stage: "bloom" }, { id: "wet", part: range.id, bar: 56, bars: 16, stage: "bloom", drying: 0.45 }],
      ghosts: [{ name: "traced from another song", energy: Array.from({ length: 72 }, (_, i) => (i < 12 ? 0.3 : i < 30 ? 0.7 : i < 44 ? 0.2 : 0.9)), turns: [12, 30, 44] }],
      paths: [{ id: "a", atBar: 40, bars: 14, rise: 1 }, { id: "b", atBar: 40, bars: 12, rise: -0.35 }],
      plots: [{ id: "p", bar: 42, bars: 12, note: "4 bars, D minor, sparse, nothing below 200 Hz, falling" }],
    };
  }
  return base;
}

export const rInk: StudyDef = {
  id: "r-ink",
  tool: "renderer",
  name: "Ink renderer",
  hint: "Wheel zooms, drag pans, click to walk from there. ?scene=stages|tiny|empty|flat|dense|extras",
  room: "light",
  mount(box, { song, player, reduced }) {
    const q = new URLSearchParams(location.search);
    const { canvas, size } = fillCanvas(box, "Ink landscape");
    const ink = createInk(canvas, { reducedMotion: reduced, tone: q.get("tone") === "dusk" ? "dusk" : "day" });
    const scene = variant(inkScene(song), q.get("scene") ?? "");
    let from = Number(q.get("from") ?? -0.5);
    let to = Number(q.get("to") ?? scene.bars + 0.5);
    let hover: string | undefined;
    let drag: { x: number; from: number; to: number; moved: boolean } | null = null;
    ink.setScene(scene);
    canvas.onwheel = (e) => {
      e.preventDefault();
      const { x } = at(canvas, e);
      const bar = ink.barAt(x);
      const k = Math.exp(e.deltaY * 0.0015);
      const span = Math.min(scene.bars + 1, Math.max(8, (to - from) * k));
      const f = (bar - from) / (to - from);
      from = bar - f * span;
      to = from + span;
    };
    canvas.onpointerdown = (e) => {
      drag = { x: e.clientX, from, to, moved: false };
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      const p = at(canvas, e);
      if (drag) {
        const d = ((e.clientX - drag.x) / size().w) * (drag.to - drag.from);
        if (Math.abs(e.clientX - drag.x) > 3) drag.moved = true;
        from = drag.from - d;
        to = drag.to - d;
        return;
      }
      const h = ink.hit(p.x, p.y);
      hover = h.kind === "part" ? h.part : undefined;
      canvas.title = h.kind === "part" ? `${scene.parts.find((x) => x.id === h.part)?.name ?? h.part}, bar ${Math.floor(h.bar) + 1}` : h.kind;
    };
    canvas.onpointerup = (e) => {
      if (drag && !drag.moved) player.seek(timeOfBar(song, ink.barAt(at(canvas, e).x)));
      drag = null;
    };
    Object.assign(window, { __ink: { ink, still: (w: number, h: number, mount = true) => renderInkStill(scene, { width: w, height: h, mount }).toDataURL("image/png") } });
    return {
      resize() {
        const s = size();
        ink.resize(s.w, s.h, s.dpr);
      },
      frame(_dt, time) {
        ink.setView({ from, to });
        ink.render({ playhead: barOfTime(song, player.time()), time, hover });
      },
      dispose: () => ink.dispose(),
    };
  },
};
