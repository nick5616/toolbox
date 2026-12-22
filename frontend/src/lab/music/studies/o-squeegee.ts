/** Overprint C, "Long pull": the song as a long banner. Paint where each stem of the second song goes down over the first. */
import { createPress, inkAt, SHEET, type PressBlock, type PressLaneKind, type PressPrint } from "@/blocks/looks/press";
import { pressGroup } from "../adapt";
import { secondSong } from "../second";
import { barOfTime, timeOfBar, type Song, type StemKind } from "../song";
import type { Player } from "../player";
import { at, fillCanvas, type StudyDef } from "../study";

const LANES: PressLaneKind[] = ["vocals", "music", "drums", "bass"];
const KIND: Record<PressLaneKind, StemKind> = { vocals: "vocals", music: "other", drums: "drums", bass: "bass" };
const CELL = 4; // bars

export const oSqueegee: StudyDef = {
  id: "o-squeegee",
  tool: "overprint",
  name: "Long pull",
  hint: "Drag across a row to print the second song there; drag again to lift it. Where both inks sit you hear both.",
  room: "wall",
  mount(box, { song, player }) {
    const { canvas, size } = fillCanvas(box, "A long banner of two songs");
    const press = createPress();
    let other: { song: Song; player: Player } | null = null;
    const cells = Math.ceil(song.bars / CELL);
    const on = [LANES.map(() => new Array<boolean>(cells).fill(true)), LANES.map(() => new Array<boolean>(cells).fill(false))];
    // a starting mashup, so there is something to look at
    for (let c = 0; c < cells; c++) {
      if (c % 6 > 2) on[1]![0]![c] = true;
      if (c % 8 > 4) on[1]![2]![c] = true;
      if (on[1]![0]![c]) on[0]![0]![c] = false;
    }
    let plate: HTMLCanvasElement[] = [];
    let paint: { value: boolean; lane: number } | null = null;
    const area = () => ({ x: 92, y: 24, w: size().w - 116, h: size().h - 48 });
    const groups = () => [pressGroup(song, 2), pressGroup(other!.song, 0)];
    /** One banner-shaped print per lane: the "bands" plate cut into a strip. */
    const build = () => {
      if (!other) return;
      const g = groups();
      plate = LANES.map((lane, li) => {
        const blocks: PressBlock[] = [];
        on.forEach((rows, gi) =>
          rows[li]!.forEach((v, c) => {
            if (v) blocks.push({ group: gi, lane, from: c / cells, to: (c + 1) / cells, src: c / cells });
          }),
        );
        const print: PressPrint = { id: `lane${li}`, seed: li, layout: "bands", angle: 0, groups: g.map((x) => ({ ...x, name: "", lanes: x.lanes.filter((l) => l.kind === lane) })), blocks, registration: [[0, 0], [2, 5]] };
        return press.render(print, 1600);
      });
    };
    const stop = secondSong((s) => {
      other = s;
      build();
    });
    const where = (x: number, y: number) => {
      const a = area();
      return { lane: Math.floor(((y - a.y) / a.h) * LANES.length), cell: Math.floor(((x - a.x) / a.w) * cells) };
    };
    const set = (x: number, y: number) => {
      const w = where(x, y);
      if (!paint || w.cell < 0 || w.cell >= cells) return;
      if (on[1]![paint.lane]![w.cell] === paint.value) return;
      on[1]![paint.lane]![w.cell] = paint.value;
      build();
    };
    canvas.onpointerdown = (e) => {
      const p = at(canvas, e);
      const w = where(p.x, p.y);
      if (p.x < 92) {
        player.play();
        return;
      }
      if (w.lane < 0 || w.lane >= LANES.length || w.cell < 0 || w.cell >= cells) return;
      if (e.button === 2 || e.altKey) {
        player.seek(timeOfBar(song, w.cell * CELL));
        player.play();
        return;
      }
      paint = { value: !on[1]![w.lane]![w.cell], lane: w.lane };
      set(p.x, p.y);
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.oncontextmenu = (e) => e.preventDefault();
    canvas.onpointermove = (e) => {
      const p = at(canvas, e);
      set(p.x, p.y);
    };
    canvas.onpointerup = () => {
      paint = null;
    };
    let was = false;
    return {
      resize() {
        const s = size();
        canvas.width = Math.round(s.w * s.dpr);
        canvas.height = Math.round(s.h * s.dpr);
      },
      frame() {
        const s = size();
        const g = canvas.getContext("2d")!;
        g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
        g.clearRect(0, 0, s.w, s.h);
        if (!other || !plate.length) return;
        const bar = barOfTime(song, player.time());
        const cell = Math.max(0, Math.min(cells - 1, Math.floor(bar / CELL)));
        if (player.playing !== was) {
          was = player.playing;
          if (was) {
            other.player.setRate(song.bpm / other.song.bpm);
            other.player.seek(timeOfBar(other.song, bar));
            other.player.play();
          } else other.player.pause();
        }
        LANES.forEach((lane, li) => {
          player.mute(KIND[lane], !on[0]![li]![cell]);
          other!.player.mute(KIND[lane], !on[1]![li]![cell]);
        });
        const a = area();
        g.save();
        g.shadowColor = "rgba(24,28,44,.3)";
        g.shadowBlur = 24;
        g.shadowOffsetY = 9;
        g.fillStyle = "#f6f2e7";
        g.fillRect(a.x - 12, a.y - 10, a.w + 24, a.h + 20);
        g.restore();
        g.save();
        g.globalCompositeOperation = "multiply";
        const rowH = a.h / LANES.length;
        plate.forEach((p, li) => {
          // the middle of the sheet is the band; take that strip of it
          const sw = p.width * 0.84;
          g.drawImage(p, p.width * 0.08, p.height * (0.07 / 1), sw, p.height * (0.81 / SHEET) * 1.15, a.x, a.y + li * rowH + 6, a.w, rowH - 12);
        });
        g.restore();
        g.fillStyle = "#2b3040";
        g.font = 'italic 14px "Iowan Old Style", Palatino, Georgia, serif';
        LANES.forEach((l, li) => g.fillText(l === "music" ? "the rest" : l, 16, a.y + li * rowH + rowH / 2 + 4));
        g.fillStyle = inkAt(2).hex;
        g.fillText(song.name, 16, 16, 300);
        g.fillStyle = inkAt(0).hex;
        g.textAlign = "right";
        g.fillText(other.song.name, s.w - 16, 16, 300);
        g.textAlign = "left";
        g.fillStyle = "rgba(30,28,44,.75)";
        g.fillRect(a.x + (bar / song.bars) * a.w, a.y - 10, 1.5, a.h + 20);
      },
      dispose() {
        stop();
        press.dispose();
      },
    };
  },
};
