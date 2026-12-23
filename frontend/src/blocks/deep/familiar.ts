/**
 * The Familiar's picture: a windowsill at night, and on it a low heap of long
 * dark hair with five eyes that do not match, a row of small flat teeth, and
 * two ears on stalks that look borrowed from a person. The ears turn toward
 * whatever it is listening to; its belly glows with the mouthfuls it is
 * keeping; its mouth opens for exactly the sound it makes. Drag a moth to
 * it to feed it. Press a finger to its mouth to shush it.
 */
import { alpha, blob, clamp, eye, fibres, fuzz, glow, grain, layer, lit, mix, near, rng, rounded, shadow, Spring, TAU, vignette, words } from "./kit";
import type { MakeScene } from "./types";

export const familiarScene: MakeScene = (host) => {
  const room = layer();
  let W = 1;
  let H = 1;
  let drag: { what: "moth" | "finger"; x: number; y: number } | null = null;
  const crouch = new Spring();
  const beak = new Spring(0, 600, 34);
  const ears = [new Spring(-0.3, 50, 9), new Spring(0.3, 50, 9)];
  const tail = new Spring(0, 30, 4);
  let gulp = 0;
  let hushed = 0;
  const notes: Array<{ x: number; y: number; vx: number; age: number; colour: string }> = [];
  let wasSinging = false;

  const size = () => Math.min(W * 0.17, H * 0.25);
  const at = () => ({ x: W * 0.47, y: H * 0.79 });
  const mouth = () => ({ x: at().x, y: at().y - size() * 0.48 });
  const bowl = () => ({ x: W * 0.16, y: H * 0.8 });
  const finger = () => ({ x: W * 0.84, y: H * 0.77 });

  const paint = (c: CanvasRenderingContext2D) => {
    const wall = c.createLinearGradient(0, 0, 0, H);
    wall.addColorStop(0, "#20192c");
    wall.addColorStop(1, "#0e0b14");
    c.fillStyle = wall;
    c.fillRect(0, 0, W, H);
    // the window: moon, roofs
    const wx = W * 0.2;
    const ww = W * 0.6;
    const wy = H * 0.06;
    const wh = H * 0.68;
    const sky = c.createLinearGradient(0, wy, 0, wy + wh);
    sky.addColorStop(0, "#0c1730");
    sky.addColorStop(1, "#2c3f5e");
    c.fillStyle = sky;
    rounded(c, wx, wy, ww, wh, ww * 0.12);
    c.fill();
    c.save();
    c.clip();
    const mx = wx + ww * 0.78;
    const my = wy + wh * 0.24;
    glow(c, mx, my, H * 0.3, "#d8e6ff", 0.3);
    c.fillStyle = "#e8eefc";
    c.beginPath();
    c.arc(mx, my, H * 0.055, 0, TAU);
    c.fill();
    c.fillStyle = "rgba(160,180,215,0.5)";
    for (const [dx, dy, rr] of [[-0.02, -0.01, 0.014], [0.018, 0.02, 0.01], [0.012, -0.024, 0.007]] as const) {
      c.beginPath();
      c.arc(mx + dx * H, my + dy * H, rr * H, 0, TAU);
      c.fill();
    }
    const r = rng(host.seed + 12);
    for (let i = 0; i < 60; i++) {
      c.fillStyle = alpha("#dfe8ff", r() * 0.7);
      c.fillRect(wx + r() * ww, wy + r() * wh * 0.55, 1.3, 1.3);
    }
    c.fillStyle = "#101830";
    let x = wx;
    while (x < wx + ww) {
      const bw = ww * (0.06 + r() * 0.1);
      const bh = wh * (0.12 + r() * 0.2);
      c.beginPath();
      c.moveTo(x, wy + wh);
      c.lineTo(x, wy + wh - bh);
      c.lineTo(x + bw / 2, wy + wh - bh - wh * 0.06 * r());
      c.lineTo(x + bw, wy + wh - bh);
      c.lineTo(x + bw, wy + wh);
      c.fill();
      if (r() < 0.6) {
        c.fillStyle = "rgba(255,206,120,0.7)";
        c.fillRect(x + bw * 0.35, wy + wh - bh * 0.6, 4, 6);
        c.fillStyle = "#101830";
      }
      x += bw;
    }
    c.restore();
    c.strokeStyle = "#3b2c34";
    c.lineWidth = 9;
    rounded(c, wx, wy, ww, wh, ww * 0.12);
    c.stroke();
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(wx + ww / 2, wy);
    c.lineTo(wx + ww / 2, wy + wh);
    c.moveTo(wx, wy + wh * 0.42);
    c.lineTo(wx + ww, wy + wh * 0.42);
    c.stroke();
    // the sill
    const sill = c.createLinearGradient(0, H * 0.76, 0, H);
    sill.addColorStop(0, "#5a3f36");
    sill.addColorStop(0.18, "#3a2724");
    sill.addColorStop(1, "#150e10");
    c.fillStyle = sill;
    c.fillRect(0, H * 0.79, W, H * 0.21);
    fibres(c, 0, H * 0.79, W, H * 0.21, 8, "#c09070", 60);
    c.fillStyle = "rgba(255,220,190,0.22)";
    c.fillRect(0, H * 0.79, W, 2);
    grain(c, W, H, 29, 0.09);
    vignette(c, W, H, 0.65);
  };

  const moth = (c: CanvasRenderingContext2D, x: number, y: number, t: number, s: number) => {
    const flap = 0.55 + 0.45 * Math.abs(Math.sin(t * 9));
    glow(c, x, y, s * 2.4, "#ffe6a0", 0.5);
    c.fillStyle = "#e8d8b0";
    for (const d of [-1, 1]) {
      c.beginPath();
      c.ellipse(x + d * s * 0.6 * flap, y - s * 0.2, s * 0.6 * flap, s * 0.42, d * 0.5, 0, TAU);
      c.ellipse(x + d * s * 0.4 * flap, y + s * 0.3, s * 0.36 * flap, s * 0.26, -d * 0.5, 0, TAU);
      c.fill();
    }
    c.fillStyle = "#6a4a30";
    c.beginPath();
    c.ellipse(x, y, s * 0.13, s * 0.55, 0, 0, TAU);
    c.fill();
  };

  return {
    draw(c, w, h, f) {
      W = w;
      H = h;
      c.drawImage(room(w, h, c.getTransform().a, paint), 0, 0, w, h);
      const m = f.meters();
      const appetite = host.get("familiar.appetite");
      const gap = m?.[1] ?? 0;
      const stock = m?.[2] ?? 0;
      const sing = m?.[7] ?? 0;
      const note = m?.[4] ?? 0;
      const from = f.parts.find((p) => p.index === Math.round(m?.[5] ?? 0));
      const s = size();
      const p = at();
      const breath = Math.sin(f.t * 1.7) * 0.015;
      const down = crouch.step((drag?.what === "finger" && near(drag.x, drag.y, mouth().x, mouth().y, s) ? 1 : 0) + (hushed > 0 ? 0.7 : 0), f.dt);
      hushed = Math.max(0, hushed - f.dt);
      gulp = Math.max(0, gulp - f.dt * 2);
      const open = beak.step(Math.max(sing, gulp), f.dt);
      // which way is the loudest part
      const loudest = f.parts.reduce((a, q) => (q.level > (a?.level ?? 0) ? q : a), f.parts[0]);
      const li = loudest ? f.parts.indexOf(loudest) / Math.max(1, f.parts.length - 1) - 0.5 : 0;

      shadow(c, p.x, p.y + 4, s * 1.25, s * 0.18, 0.75);
      // tail, out of sight mostly
      const tw = tail.step(Math.sin(f.t * 0.8) * 0.4 + sing * 1.6 * Math.sin(f.t * 11), f.dt);
      c.strokeStyle = "#171019";
      c.lineCap = "round";
      c.lineWidth = s * 0.11;
      c.beginPath();
      c.moveTo(p.x + s * 0.6, p.y - s * 0.1);
      c.bezierCurveTo(p.x + s * 1.3, p.y + s * 0.02, p.x + s * 1.5, p.y - s * (0.55 + tw * 0.3), p.x + s * (1.12 + tw * 0.25), p.y - s * (0.82 + tw * 0.1));
      c.stroke();
      glow(c, p.x + s * (1.12 + tw * 0.25), p.y - s * (0.82 + tw * 0.1), s * 0.35, "#9be8c0", 0.25 + sing * 0.6);
      const squash = 1 - down * 0.18 + breath + open * 0.04;
      const cy = p.y - s * 0.62 * squash;
      // two ears, a person's by the look of them, on stalks, turning to what they hear
      for (const [i, d] of [-1, 1].entries()) {
        const a = ears[i]!.step(d * (0.55 + down * 0.9) + li * 0.6 + (loudest ? clamp(loudest.level * 4) : 0) * -d * 0.14, f.dt);
        c.save();
        c.translate(p.x + d * s * 0.3, cy - s * 0.3);
        c.rotate(a);
        const len = s * (i ? 0.66 : 0.9) * (1 + gap * 0.12 - down * 0.25);
        c.strokeStyle = "#241a2a";
        c.lineCap = "round";
        c.lineWidth = s * 0.065;
        c.beginPath();
        c.moveTo(0, 0);
        c.quadraticCurveTo(d * s * 0.16, -len * 0.5, 0, -len);
        c.stroke();
        fuzz(c, d * s * 0.07, -len * 0.5, s * 0.04, len * 0.45, 44 + i, "rgba(150,125,165,0.6)", s * 0.06, 34);
        c.translate(0, -len - s * 0.1);
        c.scale(-d * (i ? 0.85 : 1), i ? 0.85 : 1);
        c.fillStyle = lit(c, 0, 0, s * 0.2, "#b9807a");
        c.beginPath();
        c.moveTo(-s * 0.02, s * 0.15);
        c.bezierCurveTo(-s * 0.08, s * 0.02, -s * 0.13, -s * 0.2, s * 0.02, -s * 0.19);
        c.bezierCurveTo(s * 0.17, -s * 0.17, s * 0.15, s * 0.04, s * 0.07, s * 0.08);
        c.bezierCurveTo(s * 0.02, s * 0.11, s * 0.07, s * 0.18, -s * 0.02, s * 0.15);
        c.fill();
        c.strokeStyle = "rgba(80,30,40,0.75)";
        c.lineWidth = Math.max(1, s * 0.018);
        c.beginPath();
        c.moveTo(-s * 0.02, s * 0.05);
        c.bezierCurveTo(-s * 0.09, -s * 0.14, s * 0.09, -s * 0.18, s * 0.08, -s * 0.03);
        c.bezierCurveTo(s * 0.07, s * 0.03, s * 0.01, -s * 0.01, s * 0.02, s * 0.06);
        c.stroke();
        glow(c, 0, 0, s * 0.2, loudest?.color ?? "#8a5a70", clamp((loudest?.level ?? 0) * 3) * 0.45);
        c.restore();
      }
      // body: low and wide, mostly hair
      const full = 1 + stock * 0.08 + appetite * 0.05;
      const brx = s * 0.88 * full;
      const bry = s * 0.56 * squash * full;
      c.fillStyle = lit(c, p.x, cy, s * 0.95, "#2a1f30");
      blob(c, p.x, cy, brx, bry, 61, 0.05 + sing * 0.03, f.t * 0.9);
      c.fill();
      fuzz(c, p.x, cy, brx, bry, 62, "rgba(120,100,145,0.55)", s * 0.17, 520);
      // rim light from the moon
      c.save();
      blob(c, p.x, cy, brx, bry, 61, 0.05 + sing * 0.03, f.t * 0.9);
      c.clip();
      glow(c, p.x + s * 0.65, cy - s * 0.6, s * 0.85, "#9fc0ff", 0.28);
      // the mouthfuls it is keeping, glowing through
      const r = rng(host.seed + 3);
      for (let i = 0; i < Math.round(stock * 24); i++) {
        const q = f.parts[i % Math.max(1, f.parts.length)];
        glow(c, p.x + (r() - 0.5) * s * 1.1, cy + s * (0.16 + r() * 0.3) + Math.sin(f.t * 1.3 + i) * 2, s * (0.06 + r() * 0.05), q?.color ?? "#ffe6a0", 0.3 + sing * 0.5);
      }
      c.restore();
      // eyes: five, none a pair, one of them late
      const look = drag ?? { x: from && sing > 0.05 ? W * (0.2 + (0.6 * f.parts.indexOf(from)) / Math.max(1, f.parts.length - 1)) : W * (0.5 + Math.sin(f.t * 0.23) * 0.4), y: H * (sing > 0.05 ? 0.2 : 0.5) };
      const blink = (f.t % 5.3) < 0.13 ? 1 : 0;
      const lid = Math.max(blink, down * 0.8, appetite < 0.01 ? 0.55 : 0);
      for (const [dx, dy, rr, late] of [[-0.45, -0.08, 0.1, 0], [-0.17, -0.22, 0.165, 0], [0.13, -0.15, 0.085, 0], [0.37, -0.23, 0.12, 0], [0.52, -0.01, 0.055, 0.4]] as const) {
        glow(c, p.x + dx * s, cy + dy * s, rr * s * 2.2, "#f5c860", 0.2);
        eye(c, p.x + dx * s, cy + dy * s, rr * s, look.x, look.y, late && (f.t % 5.3) < 0.55 ? 1 : lid, "#8a5a08", "#f2c96a", "#221827");
      }
      // the mouth: too wide, with small flat teeth, opening with what it says
      const my = cy + s * 0.14;
      const half = s * 0.36;
      const gapY = open * s * 0.27;
      const lip = (lower: number) => {
        c.beginPath();
        c.moveTo(p.x - half, my);
        c.quadraticCurveTo(p.x, my - s * 0.04, p.x + half, my - s * 0.03);
        c.quadraticCurveTo(p.x, my + lower, p.x - half, my);
        c.closePath();
      };
      lip(s * 0.09 + gapY * 2);
      c.fillStyle = "#14060c";
      c.fill();
      c.save();
      c.clip();
      if (open > 0.3) glow(c, p.x, my + gapY, s * 0.25, from?.color ?? "#e07080", open * 0.8);
      c.fillStyle = "#e6dcc2";
      for (let k = 0; k < 9; k++) {
        const x = p.x - half * 0.86 + (k * half * 1.72) / 8;
        const edge = 1 - ((x - p.x) / half) ** 2;
        rounded(c, x - s * 0.028, my - s * 0.035, s * 0.056, s * 0.065, 2);
        c.fill();
        rounded(c, x - s * 0.024, my + (s * 0.045 + gapY) * edge - s * 0.035, s * 0.048, s * 0.055, 2);
        c.fill();
      }
      c.restore();
      lip(s * 0.09 + gapY * 2);
      c.strokeStyle = "#7a4658";
      c.lineWidth = Math.max(1.5, s * 0.022);
      c.stroke();
      // little hands on the sill
      c.strokeStyle = "#c08a50";
      c.lineWidth = 3;
      for (const d of [-1, 1])
        for (let k = -1; k <= 1; k++) {
          c.beginPath();
          c.moveTo(p.x + d * s * 0.3 + k * 5, p.y - 8);
          c.lineTo(p.x + d * s * 0.3 + k * 8, p.y + 4);
          c.stroke();
        }

      // what it says, drifting off
      const singing = sing > 0.12;
      if (singing && !wasSinging && f.dt > 0) notes.push({ x: p.x + (rng(notes.length + Math.round(f.t * 10))() - 0.5) * s * 0.4, y: my, vx: (note % 7) - 3, age: 0, colour: from?.color ?? "#ffe6a0" });
      wasSinging = singing;
      for (let i = notes.length - 1; i >= 0; i--) {
        const n = notes[i]!;
        n.age += f.dt;
        n.y -= f.dt * H * 0.14;
        n.x += f.dt * (n.vx * 6 + Math.sin(n.age * 5) * 18);
        if (n.age > 3) notes.splice(i, 1);
        else {
          glow(c, n.x, n.y, 16, n.colour, 0.8 * (1 - n.age / 3));
          c.fillStyle = alpha("#fff8e0", 1 - n.age / 3);
          blob(c, n.x, n.y, 3.4, 3.4, i + 1, 0.3);
          c.fill();
        }
      }

      // the moth dish: the more moths, the more it has been fed
      const b = bowl();
      shadow(c, b.x, b.y + 12, s * 0.6, s * 0.12, 0.6);
      c.fillStyle = lit(c, b.x, b.y, s * 0.6, "#7a8a9c");
      c.beginPath();
      c.ellipse(b.x, b.y, s * 0.46, s * 0.28, 0, 0, Math.PI);
      c.fill();
      c.fillStyle = "#2a3040";
      c.beginPath();
      c.ellipse(b.x, b.y, s * 0.46, s * 0.08, 0, 0, TAU);
      c.fill();
      for (let i = 0; i < 3; i++) moth(c, b.x + (i - 1) * s * 0.24, b.y - s * 0.09 - Math.abs(Math.sin(f.t * 2 + i)) * 4, f.t + i, s * 0.13);
      words(c, "feed it", b.x, b.y + s * 0.42, 13, "#e8d8c0");
      // five pips of appetite in the frost on the glass
      for (let i = 0; i < 5; i++) {
        const x = W * 0.5 + (i - 2) * 20;
        c.fillStyle = appetite > i / 5 + 0.05 ? "#ffe6a0" : "rgba(230,220,200,0.2)";
        blob(c, x, H * 0.115, 5, 5, i + 2, 0.2);
        c.fill();
      }
      // the finger
      const fg = drag?.what === "finger" ? drag : { ...finger(), y: finger().y };
      c.save();
      c.translate(fg.x, fg.y);
      c.fillStyle = lit(c, 0, -s * 0.2, s * 0.5, "#d9a890");
      rounded(c, -s * 0.07, -s * 0.52, s * 0.14, s * 0.55, s * 0.07);
      c.fill();
      for (let k = 0; k < 3; k++) {
        rounded(c, s * (0.04 + k * 0.085), -s * 0.12 + k * 3, s * 0.11, s * 0.24, s * 0.05);
        c.fill();
      }
      rounded(c, -s * 0.12, -s * 0.05, s * 0.42, s * 0.26, s * 0.1);
      c.fill();
      c.fillStyle = "#394060";
      rounded(c, -s * 0.13, s * 0.18, s * 0.44, s * 0.16, 4);
      c.fill();
      c.restore();
      words(c, "shush", finger().x + s * 0.06, finger().y + s * 0.44, 13, "#e8d8c0");

      if (drag?.what === "moth") moth(c, drag.x, drag.y, f.t * 2, s * 0.16);
      words(c, hushed > 0 ? "…" : appetite < 0.01 ? "It is only listening." : sing > 0.12 ? "" : gap > 0.5 ? "It has something to say." : "It waits for a gap.", p.x, H * 0.19, Math.max(13, Math.min(18, W / 44)), "#e6ddf4");
    },

    pointer(kind, x, y) {
      const s = size();
      const b = bowl();
      const fg = finger();
      const onBowl = near(x, y, b.x, b.y - s * 0.05, s * 0.55);
      const onFinger = near(x, y, fg.x + s * 0.08, fg.y - s * 0.15, s * 0.42);
      const onIt = near(x, y, at().x, at().y - s * 0.62, s * 0.75);
      if (kind === "down") {
        if (onBowl) drag = { what: "moth", x, y };
        else if (onFinger) drag = { what: "finger", x, y };
        else if (onIt) {
          host.fire("familiar!treat");
          gulp = 0.8;
        } else return false;
        return true;
      }
      if (kind === "move" && drag) {
        drag.x = x;
        drag.y = y;
        return true;
      }
      if (kind === "up" && drag) {
        const fed = near(x, y, at().x, at().y - s * 0.65, s * 0.95);
        const tapped = drag.what === "moth" ? onBowl : onFinger;
        if (drag.what === "moth" && (fed || tapped)) {
          host.set("familiar.appetite", clamp(host.get("familiar.appetite") + 0.2));
          gulp = 1;
        } else if (drag.what === "finger" && (fed || tapped)) {
          host.fire("familiar!shush");
          host.set("familiar.appetite", clamp(host.get("familiar.appetite") - 0.2));
          hushed = 1.6;
        }
        drag = null;
        return true;
      }
      return onBowl || onFinger || onIt;
    },

    key(key, down) {
      if (!down) return false;
      if (key === "ArrowUp") {
        host.set("familiar.appetite", clamp(host.get("familiar.appetite") + 0.1));
        gulp = 1;
      } else if (key === "ArrowDown") host.set("familiar.appetite", clamp(host.get("familiar.appetite") - 0.1));
      else if (key === "Enter" || key === " ") host.fire("familiar!treat");
      else if (key === "s") {
        host.fire("familiar!shush");
        hushed = 1.6;
      } else return false;
      return true;
    },

    say(f) {
      const m = f.meters();
      const appetite = host.get("familiar.appetite");
      if (appetite < 0.01) return "It adds nothing until it is fed. It is collecting mouthfuls of your parts.";
      if (!m || !f.playing) return "It only speaks while the song plays.";
      const from = f.parts.find((p) => p.index === Math.round(m[5]!));
      const n = Math.round(m[4]!);
      const name = ["C", "C sharp", "D", "E flat", "E", "F", "F sharp", "G", "A flat", "A", "B flat", "B"][((n % 12) + 12) % 12];
      if (m[7]! > 0.1) return `Answering with a piece of ${from?.name ?? "the song"}${n > 0 ? `, retuned to ${name}` : ""}.`;
      return `Appetite ${Math.round(mix(0, 100, appetite))}%: it answers in the gaps, or at the end of a phrase if the song leaves none.`;
    },
  };
};

