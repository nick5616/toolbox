/** The press's study page: every layout from two songs, then a torn, a curled and a half-printed one. */
import { createPress, LAYOUTS, SHEET, type PressPrint, type PressState } from "@/blocks/looks/press";
import { demoSong } from "../song";
import { pressGroup } from "../adapt";
import { at, fillCanvas, type StudyDef } from "../study";

export const rPress: StudyDef = {
  id: "r-press",
  tool: "renderer",
  name: "Press renderer",
  hint: "Hover a print to run its playhead. ?ink=0,1 ?one=spiral",
  room: "wall",
  mount(box, { song }) {
    const q = new URLSearchParams(location.search);
    const { canvas, size } = fillCanvas(box, "Prints");
    const press = createPress({ flat: q.has("flat") });
    const inks = (q.get("ink") ?? "0,1").split(",").map(Number);
    const other = demoSong("Tin Orchard", 21);
    const groups = [pressGroup(song, inks[0]!), pressGroup(other, inks[1]!)];
    const one = q.get("one");
    const prints: [PressPrint, PressState][] = (one ? [one] : [...LAYOUTS, "round", "petals"]).map((layout, i) => [
      { id: `p${i}`, groups, layout: layout as PressPrint["layout"], seed: i + 3, angle: i * 0.9 },
      i === 10 ? { torn: true } : i === 11 ? { progress: 0.55, curl: 0.55 } : {},
    ]);
    let hover = -1;
    let dirty = true;
    let cells: { x: number; y: number; w: number; h: number }[] = [];
    canvas.onpointermove = (e) => {
      const p = at(canvas, e);
      const h = cells.findIndex((c) => p.x >= c.x && p.x < c.x + c.w && p.y >= c.y && p.y < c.y + c.h);
      if (h !== hover) {
        hover = h;
        dirty = true;
      }
    };
    Object.assign(window, { __press: { still: (w: number, i = 0) => press.render(prints[i]![0], w).toDataURL("image/png") } });
    return {
      resize() {
        const s = size();
        canvas.width = Math.round(s.w * s.dpr);
        canvas.height = Math.round(s.h * s.dpr);
        dirty = true;
      },
      frame(_dt, time) {
        if (!dirty && hover < 0) return;
        dirty = false;
        const s = size();
        const g = canvas.getContext("2d")!;
        g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
        g.clearRect(0, 0, s.w, s.h);
        const cols = one ? 1 : Math.ceil(prints.length / 2);
        const rows = one ? 1 : 2;
        const gap = 20;
        const pw = Math.min((s.w - gap * (cols + 1)) / cols, (s.h - gap * (rows + 1)) / rows / SHEET);
        const x0 = (s.w - cols * pw - (cols - 1) * gap) / 2;
        const y0 = (s.h - rows * pw * SHEET - (rows - 1) * gap) / 2;
        cells = prints.map((_, i) => ({ x: x0 + (i % cols) * (pw + gap), y: y0 + Math.floor(i / cols) * (pw * SHEET + gap), w: pw, h: pw * SHEET }));
        prints.forEach(([print, state], i) => {
          const c = cells[i]!;
          g.save();
          g.shadowColor = "rgba(24,28,44,.3)";
          g.shadowBlur = 16;
          g.shadowOffsetY = 7;
          g.drawImage(press.render(print, c.w * s.dpr, i === hover ? { ...state, playhead: (time * 0.07) % 1 } : state), c.x, c.y, c.w, c.h);
          g.restore();
        });
      },
      dispose: () => press.dispose(),
    };
  },
};
