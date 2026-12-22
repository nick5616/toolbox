/** Overprint A, "The wall": nine prints of two songs. Hover to hear, drag one onto another to breed, tear what fails. */
import { createPress, layoutFor, SHEET, type PressPrint } from "@/blocks/looks/press";
import { hash } from "@/blocks/looks/common/rand";
import { pressGroup } from "../adapt";
import { secondSong } from "../second";
import { barSeconds, timeOfBar, type Song } from "../song";
import type { Player } from "../player";
import { at, fillCanvas, type StudyDef } from "../study";

interface Hung {
  print: PressPrint;
  /** Where in each song its best eight bars start. */
  a: number;
  b: number;
  torn: boolean;
  born: number;
  tilt: number;
}

export const oWall: StudyDef = {
  id: "o-wall",
  tool: "overprint",
  name: "The wall",
  hint: "Hover a print to hear it. Drag one onto another to breed them. T tears it off.",
  room: "wall",
  mount(box, { song, player, reduced }) {
    const q = new URLSearchParams(location.search);
    const { canvas, size } = fillCanvas(box, "Nine prints on a wall");
    const press = createPress({ keep: 40 });
    let other: { song: Song; player: Player } | null = null;
    let wall: Hung[] = [];
    let cells: { x: number; y: number; w: number; h: number }[] = [];
    let hover = -1;
    let drag: { from: number; x: number; y: number; dx: number; dy: number } | null = null;
    let born = 0;
    let clock = 0;
    const inks: [number, number] = [0, 1];
    const make = (seed: number, a: number, b: number, layout = layoutFor(seed)): Hung => {
      const o = other!.song;
      return {
        print: {
          id: `n${seed}`,
          seed,
          layout: layout.layout,
          angle: layout.angle,
          groups: [pressGroup(song, inks[0]), pressGroup(o, inks[1])],
          // a section of each: what makes one print differ from the next
          blocks: (["vocals", "drums", "bass", "music"] as const).flatMap((lane, i) => [
            { group: 0, lane, from: 0, to: 1, src: a / song.bars + (hash(seed, i) - 0.5) * 0.04 },
            { group: 1, lane, from: hash(seed, i + 9) * 0.3, to: 1, src: b / o.bars },
          ]),
        },
        a,
        b,
        torn: false,
        born: clock,
        tilt: (hash(seed, 77) - 0.5) * 0.028,
      };
    };
    const stop = secondSong((s) => {
      other = s;
      const fixed = ["round", "petals", "bands", "nested", "weave", "spiral", "split", "rays", "mirror"] as const;
      wall = fixed.map((layout, i) => make(i + 3, (i * 11) % Math.max(8, song.bars - 8), (i * 7) % Math.max(8, s.song.bars - 8), { layout, angle: i * 0.8 + 0.2 }));
    });
    const under = (x: number, y: number, skip = -1) => cells.findIndex((c, i) => i !== skip && x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h);
    const listen = (i: number) => {
      const h = wall[i];
      if (!h || h.torn || !other) return;
      player.seek(timeOfBar(song, h.a));
      player.play();
      other.player.seek(timeOfBar(other.song, h.b));
      other.player.setRate(song.bpm / other.song.bpm);
      other.player.play();
    };
    const quiet = () => {
      player.pause();
      other?.player.pause();
    };
    const breed = (i: number, j: number) => {
      const p = wall[i]!;
      const r = wall[j]!;
      born++;
      const seed = 100 + born * 7 + i * 13 + j;
      // the child takes one parent's plate and the other's sections, and lands where the dragged one was
      wall[i] = make(seed, hash(seed, 1) < 0.5 ? p.a : r.a, hash(seed, 2) < 0.5 ? p.b : r.b, { layout: hash(seed, 3) < 0.4 ? p.print.layout : r.print.layout, angle: (p.print.angle + r.print.angle) / 2 + hash(seed, 4) });
      listen(i);
    };
    canvas.onpointerdown = (e) => {
      const p = at(canvas, e);
      const i = under(p.x, p.y);
      if (i < 0) return;
      drag = { from: i, x: p.x, y: p.y, dx: 0, dy: 0 };
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      const p = at(canvas, e);
      if (drag) {
        drag.dx = p.x - drag.x;
        drag.dy = p.y - drag.y;
        return;
      }
      const i = under(p.x, p.y);
      if (i !== hover) {
        hover = i;
        if (i >= 0) listen(i);
        else quiet();
      }
      canvas.style.cursor = i >= 0 ? "grab" : "default";
    };
    canvas.onpointerup = (e) => {
      if (!drag) return;
      const p = at(canvas, e);
      const j = under(p.x, p.y, drag.from);
      if (j >= 0 && Math.hypot(drag.dx, drag.dy) > 8) breed(drag.from, j);
      drag = null;
    };
    canvas.onpointerleave = () => {
      hover = -1;
      quiet();
    };
    canvas.onkeydown = (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        hover = (Math.max(0, hover) + (e.key === "ArrowRight" ? 1 : 8)) % 9;
        listen(hover);
      } else if (e.key.toLowerCase() === "t" && wall[hover]) wall[hover]!.torn = !wall[hover]!.torn;
      else if (e.key.toLowerCase() === "b" && wall[hover]) breed(hover, (hover + 1) % 9);
    };
    return {
      resize() {
        const s = size();
        canvas.width = Math.round(s.w * s.dpr);
        canvas.height = Math.round(s.h * s.dpr);
      },
      frame(_dt, time) {
        clock = time;
        const s = size();
        const g = canvas.getContext("2d")!;
        g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
        g.clearRect(0, 0, s.w, s.h);
        if (!wall.length) return;
        // five over four on a wide wall, three by three on a narrow one
        const cols = s.w / s.h > 1.45 ? 5 : 3;
        const rows = Math.ceil(wall.length / cols);
        const pw = Math.min((s.w - 24) / cols - 22, ((s.h - 16) / rows - 22) / SHEET);
        cells = wall.map((_, i) => {
          const row = Math.floor(i / cols);
          const inRow = Math.min(cols, wall.length - row * cols);
          return { x: (s.w - inRow * (pw + 22) + 22) / 2 + (i % cols) * (pw + 22), y: (s.h - rows * (pw * SHEET + 22) + 22) / 2 + row * (pw * SHEET + 22), w: pw, h: pw * SHEET };
        });
        const forced = q.has("hover") ? Number(q.get("hover")) : -1;
        const live = forced >= 0 ? forced : hover;
        const order = wall.map((_, i) => i).sort((a, b) => Number(a === drag?.from) - Number(b === drag?.from) || Number(a === live) - Number(b === live));
        for (const i of order) {
          const h = wall[i]!;
          const c = cells[i]!;
          const lifted = drag?.from === i;
          const up = i === live ? 1.05 : 1;
          const age = reduced ? 1 : Math.min(1, (time - h.born) / 2.2);
          const playhead = i === live && player.playing ? ((player.time() / barSeconds(song) - h.a) / 8 + 1) % 1 : i === forced ? 0.3 : undefined;
          const sheet = press.render(h.print, Math.round(c.w * s.dpr * (i === live ? 1.05 : 1)), { torn: h.torn, progress: age < 1 ? Math.round(age * 40) / 40 : undefined, curl: i === live ? 0.3 : 0, playhead: playhead === undefined ? undefined : Math.round(playhead * 160) / 160 });
          g.save();
          g.translate(c.x + c.w / 2 + (lifted ? drag!.dx : 0), c.y + c.h / 2 + (lifted ? drag!.dy : 0));
          g.rotate(h.tilt * (i === live ? 0.2 : 1));
          g.shadowColor = "rgba(24,28,44,.32)";
          g.shadowBlur = lifted || i === live ? 30 : 12;
          g.shadowOffsetY = lifted || i === live ? 16 : 5;
          g.drawImage(sheet, (-c.w * up) / 2, (-c.h * up) / 2, c.w * up, c.h * up);
          g.shadowColor = "transparent";
          // a strip of tape holds it
          g.fillStyle = "rgba(226,214,170,.75)";
          g.rotate(h.tilt * 4);
          g.fillRect(-c.w * 0.11, (-c.h * up) / 2 - 6, c.w * 0.22, 13);
          g.restore();
        }
      },
      dispose() {
        stop();
        press.dispose();
      },
    };
  },
};
