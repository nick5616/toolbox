/** Jam C, "Vessels": four glass vessels on a black table; the light in each is that stem. */
import { noise1, sample } from "@/blocks/looks/common/rand";
import { createMeters } from "../meters";
import type { StemKind } from "../song";
import { at, fillCanvas, type StudyDef } from "../study";

const COLOR: Record<string, [number, number, number]> = { vocals: [255, 126, 80], music: [108, 210, 170], drums: [214, 220, 236], bass: [112, 108, 240], other: [240, 190, 90] };

export const jVessels: StudyDef = {
  id: "j-vessels",
  tool: "jam",
  name: "Vessels",
  hint: "Draw the light up or down to set how loud. Tilt a vessel sideways to filter it. Tap the stopper to cork it.",
  room: "dark",
  mount(box, { song, player }) {
    const { canvas, size } = fillCanvas(box, "Four stems in glass vessels");
    const meters = createMeters(song, player);
    const fill = song.stems.map(() => 0.72);
    const tilt = song.stems.map(() => 0);
    const mutes = new Set<string>();
    let drag: { i: number; x: number; y: number; fill: number; tilt: number } | null = null;
    const place = (i: number) => {
      const s = size();
      const w = Math.min(170, s.w / (song.stems.length + 1));
      const h = Math.min(s.h * 0.62, w * 2.5);
      return { x: (s.w / song.stems.length) * (i + 0.5), y: s.h * 0.8, w, h };
    };
    const cork = (k: StemKind) => {
      if (mutes.has(k)) mutes.delete(k);
      else mutes.add(k);
      player.mute(k, mutes.has(k));
    };
    canvas.onpointerdown = (e) => {
      const p = at(canvas, e);
      const i = song.stems.findIndex((_, k) => Math.abs(p.x - place(k).x) < place(k).w / 2);
      if (i < 0) return;
      const v = place(i);
      if (p.y < v.y - v.h + 20) return cork(song.stems[i]!.kind);
      drag = { i, x: p.x, y: p.y, fill: fill[i]!, tilt: tilt[i]! };
      canvas.setPointerCapture(e.pointerId);
      player.play();
    };
    canvas.onpointermove = (e) => {
      if (!drag) return;
      const p = at(canvas, e);
      fill[drag.i] = Math.max(0, Math.min(1, drag.fill - (p.y - drag.y) / (place(drag.i).h * 0.75)));
      tilt[drag.i] = Math.max(-1, Math.min(1, drag.tilt + (p.x - drag.x) / 160));
    };
    canvas.onpointerup = () => {
      drag = null;
    };
    canvas.onkeydown = (e) => {
      const s = song.stems[Number(e.key) - 1];
      if (s) cork(s.kind);
    };
    const flask = (g: CanvasRenderingContext2D, w: number, h: number) => {
      g.beginPath();
      g.moveTo(-w * 0.1, -h);
      g.lineTo(-w * 0.1, -h * 0.74);
      g.bezierCurveTo(-w * 0.1, -h * 0.6, -w * 0.46, -h * 0.52, -w * 0.46, -h * 0.24);
      g.bezierCurveTo(-w * 0.46, -h * 0.04, -w * 0.3, 0, 0, 0);
      g.bezierCurveTo(w * 0.3, 0, w * 0.46, -h * 0.04, w * 0.46, -h * 0.24);
      g.bezierCurveTo(w * 0.46, -h * 0.52, w * 0.1, -h * 0.6, w * 0.1, -h * 0.74);
      g.lineTo(w * 0.1, -h);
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
        stems.forEach((stem, i) => {
          const kind = song.stems[i]!.kind;
          player.gain(kind, fill[i]! * 1.35);
          player.filter(kind, Math.max(0, -tilt[i]!) * 0.85, Math.max(0, tilt[i]!) * 0.85);
          const v = place(i);
          const [r, gr, b] = COLOR[stem.kind]!;
          const loud = stem.muted ? 0 : stem.level;
          g.globalCompositeOperation = "lighter";
          const pool = g.createRadialGradient(v.x, v.y + 6, 0, v.x, v.y + 6, v.w);
          pool.addColorStop(0, `rgba(${r},${gr},${b},${0.04 + loud * fill[i]! * 0.28})`);
          pool.addColorStop(1, "rgba(0,0,0,0)");
          g.save();
          g.translate(0, v.y + 6);
          g.scale(1, 0.3);
          g.translate(0, -v.y - 6);
          g.fillStyle = pool;
          g.fillRect(v.x - v.w, v.y - v.w, v.w * 2, v.w * 2);
          g.restore();
          g.save();
          g.translate(v.x, v.y);
          g.rotate(tilt[i]! * 0.28);
          g.save();
          flask(g, v.w, v.h);
          g.clip();
          // the liquid stays level however the glass leans
          g.rotate(-tilt[i]! * 0.28);
          const top = -v.h * 0.78 * fill[i]!;
          const q = g.createLinearGradient(0, top, 0, 0);
          q.addColorStop(0, `rgba(${r},${gr},${b},${0.18 + loud * 0.5})`);
          q.addColorStop(1, `rgba(${r},${gr},${b},${0.05 + loud * 0.2})`);
          g.fillStyle = q;
          g.beginPath();
          g.moveTo(-v.w, v.w);
          for (let x = -v.w; x <= v.w; x += 4) g.lineTo(x, top + Math.sin(x * 0.06 + t * 7 + i) * loud * 9 + (noise1(x * 0.03 + t * 2, i) - 0.5) * loud * 14);
          g.lineTo(v.w, v.w);
          g.fill();
          // bubbles are the hits of the last seconds, rising
          for (let k = 0; k < stem.history.length; k += 2) {
            const past = stem.muted ? 0 : sample(stem.history, k);
            if (past < 0.25) continue;
            const y = -v.h * 0.06 - (k / stem.history.length) * (-top);
            g.fillStyle = `rgba(255,245,225,${past * 0.5 * (1 - k / stem.history.length)})`;
            g.beginPath();
            g.arc((noise1(k * 0.9 + Math.floor(t * 3), i) - 0.5) * v.w * 0.6, y, 1 + past * 4, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
          g.strokeStyle = "rgba(214,222,235,.34)";
          g.lineWidth = 1.4;
          flask(g, v.w, v.h);
          g.stroke();
          g.strokeStyle = "rgba(255,255,255,.12)";
          g.lineWidth = 5;
          g.beginPath();
          g.moveTo(-v.w * 0.36, -v.h * 0.34);
          g.quadraticCurveTo(-v.w * 0.38, -v.h * 0.12, -v.w * 0.2, -v.h * 0.05);
          g.stroke();
          g.globalCompositeOperation = "source-over";
          if (stem.muted) {
            g.fillStyle = "#8a6a44";
            g.fillRect(-v.w * 0.12, -v.h - 20, v.w * 0.24, 24);
          }
          g.restore();
          g.fillStyle = "#8b857a";
          g.textAlign = "center";
          g.font = 'italic 13px "Iowan Old Style", Palatino, Georgia, serif';
          g.fillText(song.stems[i]!.name, v.x, v.y + 34);
        });
      },
      dispose: () => {},
    };
  },
};
