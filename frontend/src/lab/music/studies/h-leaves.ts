/** Horizon B, "Album leaves": each eight bars is a small painting in an album; the song is the order you leave them in. */
import { renderInkStill, type InkScene } from "@/blocks/looks/ink";
import { inkScene } from "../adapt";
import { barOfTime, timeOfBar } from "../song";
import { at, fillCanvas, type StudyDef } from "../study";

const BARS = 8;

export const hLeaves: StudyDef = {
  id: "h-leaves",
  tool: "horizon",
  name: "Album leaves",
  hint: "Tap a leaf to hear it. Drag a leaf to a new place in the song; D doubles it, Delete takes it out.",
  room: "wall",
  mount(box, { song, player }) {
    const { canvas, size } = fillCanvas(box, "The song as album leaves");
    const scene: InkScene = inkScene(song);
    let order = Array.from({ length: Math.ceil(song.bars / BARS) }, (_, i) => i);
    const leaves = new Map<number, HTMLCanvasElement>();
    let cells: { x: number; y: number; w: number; h: number }[] = [];
    let drag: { from: number; x: number; y: number; dx: number; dy: number; moved: boolean } | null = null;
    let now = 0;
    let hover = 0;
    let pw = 0;
    const leafOf = (k: number, w: number, h: number) => {
      let c = leaves.get(k);
      if (!c) {
        // the same landscape, seen eight bars at a time
        leaves.set(k, (c = renderInkStill({ ...scene, pin: scene.pin && Math.floor(scene.pin.bar / BARS) === k ? scene.pin : undefined }, { width: w, height: h, view: { from: k * BARS, to: (k + 1) * BARS } })));
      }
      return c;
    };
    const layout = () => {
      const s = size();
      const n = order.length;
      let cols = 1;
      let best = 0;
      for (let c = 1; c <= n; c++) {
        const rows = Math.ceil(n / c);
        const w = Math.min((s.w - 24) / c - 14, ((s.h - 24) / rows - 26) * 1.25);
        if (w > best) {
          best = w;
          cols = c;
        }
      }
      const w = best;
      const h = w / 1.25;
      const rows = Math.ceil(n / cols);
      const x0 = (s.w - cols * (w + 14) + 14) / 2;
      const y0 = (s.h - rows * (h + 26) + 12) / 2;
      cells = order.map((_, i) => ({ x: x0 + (i % cols) * (w + 14), y: y0 + Math.floor(i / cols) * (h + 26), w, h }));
      if (Math.abs(w - pw) > 2) leaves.clear();
      pw = w;
    };
    const under = (x: number, y: number) => cells.findIndex((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h);
    const play = (i: number) => {
      now = i;
      player.seek(timeOfBar(song, order[i]! * BARS));
      player.play();
    };
    canvas.onpointerdown = (e) => {
      const p = at(canvas, e);
      const i = under(p.x, p.y);
      if (i < 0) return;
      drag = { from: i, x: p.x, y: p.y, dx: 0, dy: 0, moved: false };
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      const p = at(canvas, e);
      if (!drag) {
        const i = under(p.x, p.y);
        if (i >= 0) hover = i;
        canvas.style.cursor = i >= 0 ? "grab" : "default";
        return;
      }
      drag.dx = p.x - drag.x;
      drag.dy = p.y - drag.y;
      if (Math.hypot(drag.dx, drag.dy) > 5) drag.moved = true;
    };
    canvas.onpointerup = (e) => {
      if (!drag) return;
      const p = at(canvas, e);
      const i = under(p.x, p.y);
      if (!drag.moved) play(drag.from);
      else if (i >= 0 && i !== drag.from) {
        const playingId = order[now];
        const [leaf] = order.splice(drag.from, 1);
        order.splice(i, 0, leaf!);
        now = order.indexOf(playingId!);
      }
      drag = null;
    };
    canvas.onkeydown = (e) => {
      if (e.key === "ArrowRight") hover = Math.min(order.length - 1, hover + 1);
      else if (e.key === "ArrowLeft") hover = Math.max(0, hover - 1);
      else if (e.key === "Enter") play(hover);
      else if (e.key.toLowerCase() === "d") order.splice(hover, 0, order[hover]!);
      else if ((e.key === "Delete" || e.key === "Backspace") && order.length > 1) order = order.filter((_, i) => i !== hover);
      else return;
      layout();
    };
    return {
      resize: layout,
      frame() {
        const s = size();
        if (canvas.width !== Math.round(s.w * s.dpr)) {
          canvas.width = Math.round(s.w * s.dpr);
          canvas.height = Math.round(s.h * s.dpr);
        }
        if (canvas.height !== Math.round(s.h * s.dpr)) canvas.height = Math.round(s.h * s.dpr);
        const g = canvas.getContext("2d")!;
        g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
        g.clearRect(0, 0, s.w, s.h);
        // the order of the leaves is the song: at the end of one, go to the next
        const bar = barOfTime(song, player.time());
        if (player.playing) {
          const start = order[now]! * BARS;
          if (bar < start - 0.05 || bar >= start + BARS) play((now + 1) % order.length);
        }
        order.forEach((k, i) => {
          const c = cells[i]!;
          const lifted = drag?.from === i && drag.moved;
          const x = c.x + (lifted ? drag!.dx : 0);
          const y = c.y + (lifted ? drag!.dy : 0);
          g.save();
          g.shadowColor = "rgba(30,34,40,.35)";
          g.shadowBlur = lifted ? 26 : 9;
          g.shadowOffsetY = lifted ? 14 : 4;
          g.drawImage(leafOf(k, Math.round(c.w * s.dpr), Math.round(c.h * s.dpr)), x, y, c.w, c.h);
          g.restore();
          g.fillStyle = "#3a4150";
          g.font = 'italic 12px "Iowan Old Style", Palatino, Georgia, serif';
          g.fillText(`leaf ${i + 1} · bars ${k * BARS + 1}–${Math.min(song.bars, (k + 1) * BARS)}`, x, y + c.h + 16);
          if (i === now) {
            const t = Math.max(0, Math.min(1, (bar - k * BARS) / BARS));
            g.fillStyle = "rgba(255,214,130,.9)";
            g.fillRect(x + t * c.w - 1, y, 2, c.h);
            g.strokeStyle = "#b9862c";
            g.lineWidth = 2;
            g.strokeRect(x - 2, y - 2, c.w + 4, c.h + 4);
          } else if (i === hover && document.activeElement === canvas) {
            g.strokeStyle = "#3a4150";
            g.strokeRect(x - 2, y - 2, c.w + 4, c.h + 4);
          }
        });
        // lifted leaf last, over the others
        if (drag?.moved) {
          const c = cells[drag.from]!;
          g.drawImage(leafOf(order[drag.from]!, Math.round(c.w * s.dpr), Math.round(c.h * s.dpr)), c.x + drag.dx, c.y + drag.dy, c.w, c.h);
        }
      },
      dispose: () => leaves.clear(),
    };
  },
};
