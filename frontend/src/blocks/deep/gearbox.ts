/**
 * Gearbox's picture: the middle of a very old car. A chrome stick in a slotted
 * gate, a clutch pedal, and a rev counter whose needle is the device's own. Drag
 * the stick through the gate. Hold the pedal (or the space bar) while you do,
 * or tap it to keep it down, since one mouse has one hand; otherwise listen to
 * the teeth.
 */
import { GEARS, STRAIGHT } from "../dsp/gearbox/dsp";
import { alpha, clamp, fibres, glow, grain, layer, lit, near, rng, rounded, shadow, Spring, TAU, vignette, words } from "./kit";
import type { DeepFrame, MakeScene } from "./types";

const MARK = ["R", "½", "N", "3", "2×"];
/** Where each gear sits in the gate (column -1..1, row -1 up or 1 down, 0 neutral). */
const SLOT: ReadonlyArray<readonly [number, number]> = [[-1, 1], [-1, -1], [0, 0], [0, -1], [1, -1]];

export const gearScene: MakeScene = (host) => {
  const dash = layer();
  let W = 1;
  let H = 1;
  let drag: "stick" | "pedal" | null = null;
  let spaceHeld = false;
  let pressedAt = 0;
  let dragAt = { x: 0, y: 0 };
  let choice = STRAIGHT;
  const kx = new Spring(0, 320, 26);
  const ky = new Spring(0, 320, 26);
  const needle = new Spring(0.3, 120, 14);
  const pedal = new Spring(0, 400, 28);

  const gate = () => ({ x: W * 0.62, y: H * 0.56, dx: Math.min(W * 0.11, H * 0.25), dy: H * 0.25 });
  const slot = (g: number) => {
    const t = gate();
    return { x: t.x + SLOT[g]![0] * t.dx, y: t.y + SLOT[g]![1] * t.dy };
  };
  const dial = () => ({ x: W * 0.25, y: H * 0.4, r: Math.min(W * 0.18, H * 0.3) });
  const clutch = () => ({ x: W * 0.9, y: H * 0.66, w: Math.min(W * 0.09, H * 0.2), h: H * 0.24 });

  const paint = (c: CanvasRenderingContext2D) => {
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#2a1a12");
    g.addColorStop(1, "#120a07");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    // burr walnut
    const r = rng(host.seed + 8);
    for (let i = 0; i < 130; i++) {
      c.strokeStyle = alpha(r() < 0.5 ? "#8a4a22" : "#0c0503", 0.2 + r() * 0.3);
      c.lineWidth = 1 + r() * 2;
      c.beginPath();
      c.ellipse(r() * W, r() * H * 0.82, 4 + r() * 40, 2 + r() * 12, r() * 3, 0, TAU * (0.4 + r() * 0.6));
      c.stroke();
    }
    c.fillStyle = "#0e0b0a";
    c.fillRect(0, H * 0.86, W, H * 0.14);
    fibres(c, 0, H * 0.86, W, H * 0.14, 5, "#4a3a30", 60);
    // the gate plate
    const t = gate();
    const metal = c.createLinearGradient(t.x - t.dx * 1.6, t.y - t.dy * 1.4, t.x + t.dx * 1.6, t.y + t.dy * 1.4);
    metal.addColorStop(0, "#e8e4da");
    metal.addColorStop(0.3, "#8a867e");
    metal.addColorStop(0.55, "#d8d4ca");
    metal.addColorStop(1, "#55524c");
    shadow(c, t.x + 5, t.y + 10, t.dx * 2, t.dy * 1.6, 0.6);
    c.fillStyle = metal;
    rounded(c, t.x - t.dx * 1.55, t.y - t.dy * 1.38, t.dx * 3.1, t.dy * 2.76, t.dx * 0.5);
    c.fill();
    c.save();
    c.clip();
    fibres(c, t.x - t.dx * 1.6, t.y - t.dy * 1.4, t.dx * 3.2, t.dy * 2.8, 9, "#ffffff", 120, 0.6);
    c.restore();
    c.strokeStyle = "#120d0a";
    c.lineWidth = Math.max(9, t.dx * 0.2);
    c.lineCap = "round";
    c.lineJoin = "round";
    c.beginPath();
    c.moveTo(t.x - t.dx, t.y);
    c.lineTo(t.x + t.dx, t.y);
    for (let i = 0; i < 5; i++) {
      if (i === STRAIGHT) continue;
      const s = slot(i);
      c.moveTo(s.x, t.y);
      c.lineTo(s.x, s.y);
    }
    c.stroke();
    for (let i = 0; i < 5; i++) {
      const s = slot(i);
      const row = SLOT[i]![1];
      words(c, MARK[i]!, i === STRAIGHT ? s.x + t.dx * 0.32 : s.x, i === STRAIGHT ? s.y + t.dy * 0.34 : s.y + row * t.dy * 0.22, Math.max(14, t.dy * 0.2), "#1a1410", "center", "ui-sans-serif, system-ui, sans-serif", false);
    }
    for (const [x, y] of [[-1.35, -1.18], [1.35, -1.18], [-1.35, 1.18], [1.35, 1.18]] as const) {
      c.fillStyle = "#6a665e";
      c.beginPath();
      c.arc(t.x + x * t.dx, t.y + y * t.dy, 4, 0, TAU);
      c.fill();
    }
    grain(c, W, H, 71, 0.08);
  };

  const shift = (g: number) => {
    choice = g;
    if (Math.round(host.get("gear.gear")) !== g) host.set("gear.gear", g);
  };
  const press = (on: boolean) => {
    if (host.get("gear.clutch") >= 0.5 !== on) host.set("gear.clutch", on ? 1 : 0);
  };
  const nearestSlot = (x: number, y: number) => {
    let best = 0;
    let dist = Infinity;
    for (let i = 0; i < 5; i++) {
      const s = slot(i);
      const d = (s.x - x) ** 2 + (s.y - y) ** 2;
      if (d < dist) {
        dist = d;
        best = i;
      }
    }
    return { gear: best, dist: Math.sqrt(dist) };
  };
  const onPedal = (x: number, y: number) => {
    const p = clutch();
    return Math.abs(x - p.x) < p.w * 0.75 && Math.abs(y - p.y) < p.h * 0.75;
  };

  return {
    draw(c, w, h, f: DeepFrame) {
      W = w;
      H = h;
      c.drawImage(dash(w, h, c.getTransform().a, paint), 0, 0, w, h);
      const m = f.meters();
      const want = Math.round(host.get("gear.gear"));
      const held = host.get("gear.clutch") >= 0.5;
      const grinding = (m?.[3] ?? 0) > 0.5;
      const slam = m?.[4] ?? 0;
      const engaged = m && f.playing ? Math.round(m[1]!) : want;
      const t = gate();
      const shake = grinding ? Math.sin(f.t * 90) * 3 : 0;

      // the rev counter
      const d = dial();
      const revs = needle.step(f.playing ? (m?.[0] ?? 0.45) : 0.05, f.dt);
      shadow(c, d.x + 4, d.y + 10, d.r * 1.3, d.r * 1.2, 0.6);
      const bezel = c.createLinearGradient(d.x - d.r, d.y - d.r, d.x + d.r, d.y + d.r);
      bezel.addColorStop(0, "#f4f0e4");
      bezel.addColorStop(0.45, "#77736a");
      bezel.addColorStop(1, "#c8c4b8");
      c.fillStyle = bezel;
      c.beginPath();
      c.arc(d.x, d.y, d.r * 1.1, 0, TAU);
      c.fill();
      c.fillStyle = "#efe6cc";
      c.beginPath();
      c.arc(d.x, d.y, d.r, 0, TAU);
      c.fill();
      glow(c, d.x, d.y, d.r, "#ffb860", 0.18 + clamp(f.master * 2) * 0.3);
      const angle = (v: number) => Math.PI * 0.75 + v * Math.PI * 1.5;
      c.strokeStyle = "#c0261c";
      c.lineWidth = d.r * 0.09;
      c.beginPath();
      c.arc(d.x, d.y, d.r * 0.86, angle(0.82), angle(1));
      c.stroke();
      for (let i = 0; i <= 40; i++) {
        const a = angle(i / 40);
        const major = i % 5 === 0;
        c.strokeStyle = "#2a2018";
        c.lineWidth = major ? 2 : 0.8;
        c.beginPath();
        c.moveTo(d.x + Math.cos(a) * d.r * (major ? 0.74 : 0.8), d.y + Math.sin(a) * d.r * (major ? 0.74 : 0.8));
        c.lineTo(d.x + Math.cos(a) * d.r * 0.88, d.y + Math.sin(a) * d.r * 0.88);
        c.stroke();
        if (major) words(c, `${i / 5}`, d.x + Math.cos(a) * d.r * 0.6, d.y + Math.sin(a) * d.r * 0.6, d.r * 0.13, "#2a2018", "center", "ui-serif, Georgia, serif", false);
      }
      words(c, "revs", d.x, d.y + d.r * 0.34, d.r * 0.14, "#5a4a38");
      words(c, GEARS[engaged]!.toLowerCase(), d.x, d.y + d.r * 0.55, d.r * 0.15, "#8a2418");
      const a = angle(clamp(revs + (grinding ? Math.sin(f.t * 47) * 0.06 : 0)));
      c.strokeStyle = "#d8301c";
      c.lineWidth = 3;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(d.x - Math.cos(a) * d.r * 0.15, d.y - Math.sin(a) * d.r * 0.15);
      c.lineTo(d.x + Math.cos(a) * d.r * 0.82, d.y + Math.sin(a) * d.r * 0.82);
      c.stroke();
      c.fillStyle = lit(c, d.x, d.y, d.r * 0.12, "#3a342c");
      c.beginPath();
      c.arc(d.x, d.y, d.r * 0.1, 0, TAU);
      c.fill();
      c.fillStyle = "rgba(255,255,255,0.1)";
      c.beginPath();
      c.ellipse(d.x - d.r * 0.25, d.y - d.r * 0.45, d.r * 0.6, d.r * 0.28, -0.5, 0, TAU);
      c.fill();
      // the gear lamps, one of which is on
      for (let i = 0; i < 5; i++) {
        const x = d.x + (i - 2) * d.r * 0.42;
        const y = d.y + d.r * 1.34;
        const on = engaged === i;
        const waiting = want === i && !on;
        c.fillStyle = on ? "#ffc050" : waiting ? "#8a6428" : "#241a12";
        c.beginPath();
        c.arc(x, y, 5, 0, TAU);
        c.fill();
        if (on) glow(c, x, y, 18, "#ffb040", 0.8);
        words(c, MARK[i]!, x, y + 16, 12, on ? "#ffe0a0" : "#a89070", "center", "ui-sans-serif, system-ui, sans-serif", false);
      }

      // the stick
      const target = drag === "stick" ? dragAt : slot(want);
      const px = kx.step(target.x - t.x, f.dt) + t.x + shake;
      const py = ky.step(target.y - t.y, f.dt) + t.y;
      const base = { x: t.x, y: t.y + t.dy * 0.35 };
      // leather boot
      for (let i = 5; i >= 0; i--) {
        const k = i / 6;
        c.fillStyle = i % 2 ? "#2a1610" : "#1c0e0a";
        c.beginPath();
        c.ellipse(base.x + (px - base.x) * (1 - k) * 0.25, base.y - (1 - k) * H * 0.07, t.dx * (0.28 + k * 0.3), H * (0.03 + k * 0.025), 0, 0, TAU);
        c.fill();
      }
      const topY = py - H * 0.2;
      const chrome = c.createLinearGradient(px - 8, 0, px + 8, 0);
      chrome.addColorStop(0, "#4a4a50");
      chrome.addColorStop(0.35, "#ffffff");
      chrome.addColorStop(0.6, "#8a8a92");
      chrome.addColorStop(1, "#2a2a30");
      c.strokeStyle = chrome;
      c.lineWidth = 11;
      c.beginPath();
      c.moveTo(base.x, base.y - H * 0.06);
      c.quadraticCurveTo(base.x + (px - base.x) * 0.4, base.y - H * 0.15, px, topY);
      c.stroke();
      // the knob, with an amber something set in it
      const kr = Math.min(t.dx * 0.34, H * 0.075);
      c.fillStyle = lit(c, px, topY, kr, "#3a1a12");
      c.beginPath();
      c.arc(px, topY, kr, 0, TAU);
      c.fill();
      glow(c, px, topY, kr * 0.9, "#ffa030", 0.35 + clamp(f.master * 2.5) * 0.6);
      words(c, MARK[want]!, px, topY, kr * 0.8, "#fff0d0", "center", "ui-sans-serif, system-ui, sans-serif", false);
      c.fillStyle = "rgba(255,255,255,0.45)";
      c.beginPath();
      c.ellipse(px - kr * 0.35, topY - kr * 0.45, kr * 0.28, kr * 0.16, -0.6, 0, TAU);
      c.fill();
      // where the ball will go when let go
      if (drag === "stick") {
        const s = slot(nearestSlot(dragAt.x, dragAt.y).gear);
        c.strokeStyle = "#ffc050";
        c.lineWidth = 2;
        c.beginPath();
        c.arc(s.x, s.y, 16, 0, TAU);
        c.stroke();
      }
      if (grinding) {
        const r = rng(Math.floor(f.t * 30));
        for (let i = 0; i < 14; i++) {
          const x = t.x + (r() - 0.5) * t.dx * 1.4;
          const y = t.y + (r() - 0.5) * t.dy * 0.4;
          c.strokeStyle = alpha("#ffd060", 0.5 + r() * 0.5);
          c.lineWidth = 1.5;
          c.beginPath();
          c.moveTo(x, y);
          c.lineTo(x + (r() - 0.5) * 30, y - r() * 26);
          c.stroke();
        }
      }

      // the clutch
      const p = clutch();
      const down = pedal.step(held ? 1 : 0, f.dt);
      shadow(c, p.x, p.y + p.h * 0.7, p.w * 0.8, p.h * 0.12, 0.6);
      c.strokeStyle = "#3a3834";
      c.lineWidth = 9;
      c.beginPath();
      c.moveTo(p.x, H);
      c.lineTo(p.x, p.y + down * p.h * 0.28);
      c.stroke();
      c.save();
      c.translate(p.x, p.y + down * p.h * 0.28);
      c.scale(1, 1 - down * 0.22);
      c.fillStyle = lit(c, 0, -p.h * 0.2, p.h * 0.8, "#5a5650");
      rounded(c, -p.w / 2, -p.h / 2, p.w, p.h, p.w * 0.2);
      c.fill();
      c.fillStyle = "#14120f";
      for (let i = 0; i < 5; i++) {
        rounded(c, -p.w * 0.38, -p.h * 0.38 + i * p.h * 0.17, p.w * 0.76, p.h * 0.085, 3);
        c.fill();
      }
      c.restore();
      words(c, held ? "clutch in" : "clutch", p.x, p.y - p.h * 0.68, 13, held ? "#ffd890" : "#c0a880");
      if (slam > 0.05) glow(c, W / 2, H, W * 0.8, "#ffb040", slam * 0.55);
      vignette(c, W, H, 0.55);
      words(c, grinding ? "Grrrnk. Clutch, next time." : held ? "Hanging. Pick a gear, then let go." : engaged === STRAIGHT ? "Cruising." : `${GEARS[engaged]}.`, W * 0.62, H * 0.075, Math.max(13, Math.min(19, W / 42)), grinding ? "#ffb080" : "#f4e0c0");
    },

    pointer(kind, x, y) {
      const want = Math.round(host.get("gear.gear"));
      const s = slot(want);
      const kr = Math.max(28, H * 0.09);
      const onKnob = near(x, y, s.x, s.y - H * 0.2, kr) || near(x, y, s.x, s.y, kr * 0.7);
      const at = nearestSlot(x, y);
      if (kind === "down") {
        if (onPedal(x, y)) {
          if (host.get("gear.clutch") >= 0.5) press(false);
          else {
            drag = "pedal";
            pressedAt = performance.now();
            press(true);
          }
        } else if (onKnob) {
          drag = "stick";
          dragAt = { x: s.x, y: s.y };
        } else if (at.dist < kr) shift(at.gear);
        else return false;
        return true;
      }
      if (kind === "move" && drag === "stick") {
        const t = gate();
        // the knob rides above the gate slot it is in
        dragAt = { x: clamp(x, t.x - t.dx, t.x + t.dx), y: clamp(y + H * 0.12, t.y - t.dy, t.y + t.dy) };
        return true;
      }
      if (kind === "up" && drag) {
        if (drag === "stick") shift(nearestSlot(dragAt.x, dragAt.y).gear);
        // a tap leaves it down; a held pedal comes up with the foot
        else if (performance.now() - pressedAt > 300) press(false);
        drag = null;
        return true;
      }
      return onPedal(x, y) || onKnob || at.dist < kr;
    },

    key(key, down) {
      if (key === " " || key === "c") {
        if (down !== spaceHeld) {
          spaceHeld = down;
          press(down);
        }
        return true;
      }
      if (!down) return false;
      choice = Math.round(host.get("gear.gear"));
      if (key >= "1" && key <= "5") shift(Number(key) - 1);
      else if (key === "ArrowUp" || key === "ArrowRight") shift(Math.min(4, choice + 1));
      else if (key === "ArrowDown" || key === "ArrowLeft") shift(Math.max(0, choice - 1));
      else return false;
      return true;
    },

    say(f) {
      const m = f.meters();
      if (host.get("gear.clutch") >= 0.5) return "Clutch in: the last eighth goes round and round, getting duller. Let go (or tap the pedal again) and it slams back on the beat.";
      if ((m?.[3] ?? 0) > 0.5) return "Missed shift: the old gear and the new one are both playing, until the bar comes round.";
      return [
        "Reverse: each beat plays the one before it backwards.",
        "Half-time: every two beats play the first of them at half speed, an octave down.",
        "Straight: the song, untouched. Shift with the clutch in to change cleanly.",
        "Triplet: the last beat dealt out again in threes, at the same pitch.",
        "Double-time: the last beat twice over at twice the speed, an octave up.",
      ][Math.round(host.get("gear.gear"))]!;
    },
  };
};
