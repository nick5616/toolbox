/** Horizon C, "Moon screen": the song painted round a moon gate. Turn it like a wheel; time passes under the plumb line. */
import { renderInkStill, type InkScene } from "@/blocks/looks/ink";
import { inkScene } from "../adapt";
import { barOfTime, barSeconds, timeOfBar } from "../song";
import { at, fillCanvas, type StudyDef } from "../study";

export const hScreen: StudyDef = {
  id: "h-screen",
  tool: "horizon",
  name: "Moon screen",
  hint: "Turn the painting to travel. Tap a seal to take that part out, and it leaves the picture.",
  room: "light",
  mount(box, { song, player }) {
    const { canvas, size } = fillCanvas(box, "The song as a round screen");
    let scene: InkScene = { ...inkScene(song), pin: undefined };
    let disc: HTMLCanvasElement | null = null;
    let radius = 0;
    let drag: { angle: number; time: number; moved: boolean } | null = null;
    const seals = () => {
      const s = size();
      return song.stems.map((stem, i) => ({ stem, x: 56, y: s.h / 2 + (i - (song.stems.length - 1) / 2) * 62, r: 22 }));
    };
    /** Bends the long painting into a ring, one thin wedge at a time. */
    const bend = () => {
      const s = size();
      radius = Math.min(s.w - 160, s.h - 40) / 2;
      const R = radius * s.dpr;
      const stripH = Math.round(R * 0.82);
      const stripW = Math.min(4096, Math.round(Math.PI * 2 * R * 0.78));
      const strip = renderInkStill(scene, { width: stripW, height: stripH, view: { from: 0, to: song.bars } });
      const c = document.createElement("canvas");
      c.width = c.height = Math.ceil(R * 2) + 4;
      const g = c.getContext("2d")!;
      g.translate(c.width / 2, c.height / 2);
      const slices = 900;
      const sw = stripW / slices;
      const wide = ((Math.PI * 2 * R) / slices) * 1.6;
      for (let i = 0; i < slices; i++) {
        g.save();
        g.rotate((i / slices) * Math.PI * 2);
        g.drawImage(strip, i * sw, 0, sw, stripH, -wide / 2, -R, wide, stripH);
        g.restore();
      }
      disc = c;
    };
    const angleAt = (x: number, y: number) => Math.atan2(y - size().h / 2, x - (size().w / 2 + 40));
    canvas.onpointerdown = (e) => {
      const p = at(canvas, e);
      const seal = seals().find((k) => Math.hypot(p.x - k.x, p.y - k.y) < k.r + 6);
      if (seal) return toggle(seal.stem.id);
      drag = { angle: angleAt(p.x, p.y), time: player.time(), moved: false };
      canvas.setPointerCapture(e.pointerId);
    };
    const muted = new Set<string>();
    const toggle = (id: string) => {
      if (muted.has(id)) muted.delete(id);
      else muted.add(id);
      player.mute(id as "bass", muted.has(id));
      scene = { ...scene, parts: scene.parts.map((p) => ({ ...p, muted: muted.has(p.id === "shine" ? "other" : p.id) })) };
      bend();
    };
    canvas.onpointermove = (e) => {
      if (!drag) return;
      const p = at(canvas, e);
      let d = angleAt(p.x, p.y) - drag.angle;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(d) > 0.02) drag.moved = true;
      if (drag.moved) player.seek(drag.time - (d / (Math.PI * 2)) * song.bars * barSeconds(song));
    };
    canvas.onpointerup = () => {
      if (drag && !drag.moved) {
        if (player.playing) player.pause();
        else player.play();
      }
      drag = null;
    };
    canvas.onkeydown = (e) => {
      const n = Number(e.key);
      if (n >= 1 && n <= song.stems.length) toggle(song.stems[n - 1]!.id);
      if (e.key === "ArrowRight") player.seek(player.time() + barSeconds(song));
      if (e.key === "ArrowLeft") player.seek(player.time() - barSeconds(song));
      if (e.key === "Home") player.seek(timeOfBar(song, 0));
    };
    return {
      resize() {
        const s = size();
        canvas.width = Math.round(s.w * s.dpr);
        canvas.height = Math.round(s.h * s.dpr);
        bend();
      },
      frame() {
        if (!disc) return;
        const s = size();
        const g = canvas.getContext("2d")!;
        g.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
        g.clearRect(0, 0, s.w, s.h);
        const cx = s.w / 2 + 40;
        const cy = s.h / 2;
        const turn = (barOfTime(song, player.time()) / song.bars) * Math.PI * 2;
        g.save();
        g.shadowColor = "rgba(50,40,20,.35)";
        g.shadowBlur = 30;
        g.shadowOffsetY = 10;
        g.fillStyle = "#ded8c3";
        g.beginPath();
        g.arc(cx, cy, radius, 0, Math.PI * 2);
        g.fill();
        g.restore();
        g.save();
        g.beginPath();
        g.arc(cx, cy, radius, 0, Math.PI * 2);
        g.clip();
        g.translate(cx, cy);
        g.rotate(-turn);
        g.drawImage(disc, -disc.width / 2 / s.dpr, -disc.height / 2 / s.dpr, disc.width / s.dpr, disc.height / s.dpr);
        g.restore();
        // the gate: a still pool in the middle, a lacquer rim, and the plumb line that says "now"
        g.fillStyle = "#d8d2bc";
        g.beginPath();
        g.arc(cx, cy, radius * 0.2, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = "#3b2a22";
        g.lineWidth = 9;
        g.beginPath();
        g.arc(cx, cy, radius + 4, 0, Math.PI * 2);
        g.stroke();
        g.strokeStyle = "#b9944e";
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(cx, cy, radius - 2, 0, Math.PI * 2);
        g.moveTo(cx + radius * 0.2, cy);
        g.arc(cx, cy, radius * 0.2, 0, Math.PI * 2);
        g.stroke();
        g.beginPath();
        g.moveTo(cx, cy - radius - 10);
        g.lineTo(cx, cy - radius * 0.2);
        g.stroke();
        g.fillStyle = "#3b2a22";
        g.textAlign = "center";
        g.font = 'italic 15px "Iowan Old Style", Palatino, Georgia, serif';
        g.fillText(`bar ${Math.max(1, Math.floor(barOfTime(song, player.time())) + 1)}`, cx, cy + 5);
        for (const k of seals()) {
          g.fillStyle = muted.has(k.stem.id) ? "transparent" : "#a93420";
          g.strokeStyle = "#a93420";
          g.lineWidth = 1.5;
          g.beginPath();
          g.roundRect(k.x - k.r, k.y - k.r, k.r * 2, k.r * 2, 3);
          g.fill();
          g.stroke();
          g.fillStyle = muted.has(k.stem.id) ? "#a93420" : "#f0e2c4";
          g.fillText(k.stem.kind, k.x, k.y + 4);
        }
      },
      dispose: () => {
        disc = null;
      },
    };
  },
};
