/** Jam B, "Four strings": each stem strung across a dark room, ringing with its own sound. */
import { sample } from "@/blocks/looks/common/rand";
import { createMeters } from "../meters";
import type { StemKind } from "../song";
import { at, fillCanvas, type StudyDef } from "../study";

const COLOR: Record<string, [number, number, number]> = { vocals: [255, 138, 92], music: [150, 214, 186], drums: [228, 228, 236], bass: [136, 136, 236], other: [240, 200, 110] };

export const jStrings: StudyDef = {
  id: "j-strings",
  tool: "jam",
  name: "Four strings",
  hint: "Bend a string down to close it, up to thin it. Pinch at the pegs to mute. Pluck to hear it alone.",
  room: "dark",
  mount(box, { song, player }) {
    const { canvas, size } = fillCanvas(box, "Four stems as strings");
    const meters = createMeters(song, player);
    const bend = song.stems.map(() => 0);
    const mutes = new Set<string>();
    let drag: { i: number; y: number; x: number; moved: boolean } | null = null;
    const rest = (i: number) => size().h * (0.17 + (i / Math.max(1, song.stems.length - 1)) * 0.66);
    const near = (y: number) => song.stems.map((_, i) => ({ i, d: Math.abs(y - rest(i) - bend[i]!) })).sort((a, b) => a.d - b.d)[0]!;
    canvas.onpointerdown = (e) => {
      const p = at(canvas, e);
      const n = near(p.y);
      const s = size();
      if (p.x < 90 || p.x > s.w - 90) {
        const k = song.stems[n.i]!.kind;
        if (mutes.has(k)) mutes.delete(k);
        else mutes.add(k);
        player.mute(k, mutes.has(k));
        return;
      }
      drag = { i: n.i, y: p.y, x: p.x, moved: false };
      canvas.setPointerCapture(e.pointerId);
      player.play();
    };
    canvas.onpointermove = (e) => {
      if (!drag) return;
      const p = at(canvas, e);
      drag.x = p.x;
      if (Math.abs(p.y - drag.y) > 4) drag.moved = true;
      if (drag.moved) bend[drag.i] = Math.max(-110, Math.min(110, p.y - drag.y));
    };
    canvas.onpointerup = () => {
      if (drag && !drag.moved) {
        // a pluck: that one alone for a moment
        const k = song.stems[drag.i]!.kind;
        for (const s of song.stems) player.gain(s.kind, s.kind === k ? 1.2 : 0.15);
        setTimeout(() => song.stems.forEach((s) => player.gain(s.kind, 1)), 900);
      }
      drag = null;
    };
    canvas.ondblclick = () => bend.fill(0);
    canvas.onkeydown = (e) => {
      const i = Number(e.key) - 1;
      const k = song.stems[i]?.kind as StemKind | undefined;
      if (!k) return;
      if (mutes.has(k)) mutes.delete(k);
      else mutes.add(k);
      player.mute(k, mutes.has(k));
    };
    return {
      resize() {
        const s = size();
        canvas.width = Math.round(s.w * s.dpr);
        canvas.height = Math.round(s.h * s.dpr);
      },
      frame(dt) {
        const s = size();
        const g = canvas.getContext("2d")!;
        g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
        g.globalCompositeOperation = "source-over";
        g.fillStyle = "#0b0a0d";
        g.fillRect(0, 0, s.w, s.h);
        const stems = meters(dt, mutes);
        const t = player.time();
        g.lineCap = "round";
        stems.forEach((stem, i) => {
          const kind = song.stems[i]!.kind;
          player.filter(kind, Math.max(0, bend[i]! / 110) * 0.85, Math.max(0, -bend[i]! / 110) * 0.85);
          const [r, gr, b] = COLOR[stem.kind]!;
          const y0 = rest(i);
          const loud = stem.muted ? 0 : stem.level;
          g.globalCompositeOperation = "lighter";
          // a sheaf of hairs: the last seconds of the sound travel along the string
          for (let h = -4; h <= 4; h++) {
            g.strokeStyle = `rgba(${r},${gr},${b},${stem.muted ? (h ? 0 : 0.18) : 0.09 + 0.5 * Math.exp(-h * h / 3) * (0.3 + loud)})`;
            g.lineWidth = h ? 0.7 : 1.4;
            g.beginPath();
            for (let x = 40; x <= s.w - 40; x += 3) {
              const u = (x - 40) / (s.w - 80);
              const past = stem.muted ? 0 : sample(stem.history, u * (stem.history.length - 1));
              const pin = Math.sin(Math.PI * u);
              const grab = drag && drag.i === i ? Math.max(0, 1 - Math.abs(x - drag.x) / (u * s.w < drag.x ? drag.x - 40 : s.w - 40 - drag.x)) : pin;
              const wave = Math.sin(u * (36 + i * 17) - t * (14 + i * 6) + h * 0.35) * past * pin * (30 + h * 3);
              const y = y0 + bend[i]! * grab + wave + h * past * 4 * pin;
              if (x === 40) g.moveTo(x, y);
              else g.lineTo(x, y);
            }
            g.stroke();
          }
          g.globalCompositeOperation = "source-over";
          for (const x of [40, s.w - 40]) {
            const peg = g.createRadialGradient(x - 3, y0 - 3, 1, x, y0, 11);
            peg.addColorStop(0, "#d8c9a8");
            peg.addColorStop(1, "#4a3f2e");
            g.fillStyle = peg;
            g.beginPath();
            g.arc(x, y0, 10, 0, Math.PI * 2);
            g.fill();
          }
          g.fillStyle = `rgba(${r},${gr},${b},.8)`;
          g.font = 'italic 13px "Iowan Old Style", Palatino, Georgia, serif';
          g.fillText(stem.muted ? `${song.stems[i]!.name}, pinched` : song.stems[i]!.name, 56, y0 - 18);
        });
      },
      dispose: () => {},
    };
  },
};
