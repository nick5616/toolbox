/** Overprint B, "The bed": one big sheet. Slide the second plate until the beats register, then pull the squeegee. */
import { createPress, drawRegister, inRegister, LAYOUTS, SHEET, inkAt, type PressPrint } from "@/blocks/looks/press";
import { pressGroup } from "../adapt";
import { secondSong } from "../second";
import { barOfTime, barSeconds, timeOfBar, type Song } from "../song";
import type { Player } from "../player";
import { at, fillCanvas, type StudyDef } from "../study";

export const oBed: StudyDef = {
  id: "o-bed",
  tool: "overprint",
  name: "The bed",
  hint: "Slide the strip until the two inks snap into register. Drag across the sheet to pull the squeegee; wheel changes the plate.",
  room: "wall",
  mount(box, { song, player }) {
    const q = new URLSearchParams(location.search);
    const { canvas, size } = fillCanvas(box, "The printing bed");
    const press = createPress();
    let other: { song: Song; player: Player } | null = null;
    let layout = Math.max(0, LAYOUTS.indexOf((q.get("plate") ?? "round") as PressPrint["layout"]));
    let offsetMs = Number(q.get("off") ?? 190);
    let pulled = Number(q.get("pull") ?? 1);
    let inks: [number, number] = [0, 1];
    let print: PressPrint | null = null;
    let drag: { kind: "strip" | "pull"; x: number; offset: number } | null = null;
    const rebuild = () => {
      if (!other) return;
      const beats = offsetMs / (240000 / song.bpm);
      print = {
        id: "bed",
        seed: 4,
        layout: LAYOUTS[layout]!,
        angle: 0.35,
        groups: [pressGroup(song, inks[0]), pressGroup(other.song, inks[1])],
        // out of time on the clock is out of register on paper
        registration: [
          [0, 0],
          [inRegister(offsetMs) ? 0 : beats * 160, inRegister(offsetMs) ? 0 : beats * 40],
        ],
      };
    };
    const stop = secondSong((s) => {
      other = s;
      rebuild();
    });
    const stripY = () => size().h - 108;
    const sheet = () => {
      const s = size();
      const w = Math.min(s.w - 200, (stripY() - 28) / SHEET);
      return { x: (s.w - w) / 2, y: 14, w, h: w * SHEET };
    };
    const sync = () => {
      if (!other) return;
      other.player.setRate(song.bpm / other.song.bpm);
      other.player.seek(timeOfBar(other.song, barOfTime(song, player.time())) + offsetMs / 1000);
    };
    let was = false;
    canvas.onpointerdown = (e) => {
      const p = at(canvas, e);
      const sh = sheet();
      const swatch = [0, 1].find((i) => Math.hypot(p.x - 44, p.y - (60 + i * 56)) < 24);
      if (swatch !== undefined) {
        inks = [...inks];
        inks[swatch] = (inks[swatch]! + 1) % 8;
        if (inks[0] === inks[1]) inks[swatch] = (inks[swatch]! + 1) % 8;
        return rebuild();
      }
      drag = { kind: p.y > stripY() ? "strip" : "pull", x: p.x, offset: offsetMs };
      if (drag.kind === "pull") pulled = Math.max(0, Math.min(1, (p.x - sh.x) / sh.w));
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
      if (!drag) return;
      const p = at(canvas, e);
      const sh = sheet();
      if (drag.kind === "pull") pulled = Math.max(0, Math.min(1, (p.x - sh.x) / sh.w));
      else {
        offsetMs = drag.offset + ((p.x - drag.x) / size().w) * 4 * (60000 / song.bpm);
        if (inRegister(offsetMs)) offsetMs = 0;
        rebuild();
      }
    };
    canvas.onpointerup = () => {
      if (drag?.kind === "strip") sync();
      if (drag?.kind === "pull" && pulled > 0.93) pulled = 1;
      drag = null;
    };
    canvas.onwheel = (e) => {
      e.preventDefault();
      layout = (layout + Math.sign(e.deltaY) + LAYOUTS.length) % LAYOUTS.length;
      rebuild();
    };
    canvas.onkeydown = (e) => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        offsetMs += (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 50 : 5);
        if (inRegister(offsetMs)) offsetMs = 0;
        sync();
      } else if (e.key === "ArrowUp") layout = (layout + 1) % LAYOUTS.length;
      else if (e.key === "ArrowDown") layout = (layout + LAYOUTS.length - 1) % LAYOUTS.length;
      else return;
      rebuild();
    };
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
        if (!print || !other) return;
        if (player.playing !== was) {
          was = player.playing;
          if (was) {
            sync();
            other.player.play();
          } else other.player.pause();
        }
        const bar = barOfTime(song, player.time());
        const sh = sheet();
        g.save();
        g.shadowColor = "rgba(24,28,44,.35)";
        g.shadowBlur = 26;
        g.shadowOffsetY = 10;
        g.drawImage(press.render(print, Math.round(sh.w * s.dpr), { progress: pulled < 1 ? pulled : undefined }), sh.x, sh.y, sh.w, sh.h);
        g.restore();
        if (pulled < 1) {
          const x = sh.x + pulled * sh.w;
          g.fillStyle = "#6d4a2a";
          g.fillRect(x - 5, sh.y - 12, 16, sh.h + 24);
          g.fillStyle = "#23252b";
          g.fillRect(x - 8, sh.y - 8, 4, sh.h + 16);
        }
        [0, 1].forEach((i) => {
          g.fillStyle = inkAt(inks[i]!).hex;
          g.beginPath();
          g.arc(44, 60 + i * 56, 20, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = "#2b3040";
          g.font = "12px ui-sans-serif, system-ui, sans-serif";
          g.fillText(i ? other!.song.name : song.name, 16, 94 + i * 56, 150);
        });
        g.fillText(`plate: ${print.layout}`, 16, 190);
        g.fillText(offsetMs === 0 ? "in register" : `${offsetMs > 0 ? "+" : ""}${Math.round(offsetMs)} ms out`, 16, 208);
        // drums and bass, so a song whose drums sit out still has something to line up
        const hits = (x: Song) =>
          x.stems
            .filter((k) => k.kind === "drums" || k.kind === "bass")
            .flatMap((k) => k.onsets)
            .map((o) => ({ ms: o.bar * barSeconds(x) * 1000 * (x.bpm / song.bpm), strength: o.strength }));
        const beatMs = 60000 / song.bpm;
        const from = Math.floor(Math.max(0, bar) / 2) * beatMs * 8 + (bar < 1 ? beatMs * 16 : 0);
        g.save();
        g.translate(0, stripY());
        g.beginPath();
        g.rect(0, 0, s.w, 108);
        g.clip();
        drawRegister(g, s.w, 108, { a: hits(song), b: hits(other.song), inkA: inks[0], inkB: inks[1], offsetMs, fromMs: from, toMs: from + beatMs * 8, beatMs });
        g.restore();
        if (player.playing) {
          g.fillStyle = "rgba(30,28,44,.7)";
          g.fillRect(((bar * 4 * beatMs - from) / (beatMs * 8)) * s.w, stripY(), 2, 108);
        }
      },
      dispose() {
        stop();
        press.dispose();
      },
    };
  },
};
