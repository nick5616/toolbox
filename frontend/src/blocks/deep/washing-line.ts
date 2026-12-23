/**
 * Washing Line's picture: a back yard at dusk. Put a part in the basket by the
 * pole. Every time it finishes a phrase, its last word is pegged out: a garment
 * as long as the word, and after it the same garment again and again, fading,
 * each one as far along the line as its copy is late.
 */
import { alpha, clamp, glow, grain, layer, lit, mix, rng, rounded, shade, shadow, Spring, TAU, vignette, words } from "./kit";
import type { DeepFrame, MakeScene } from "./types";

const EVERY = ["1/8", "dotted", "1/4"];

export const lineScene: MakeScene = (host) => {
  const yard = layer();
  let W = 1;
  let H = 1;
  let drag: { what: "part" | "pole"; part: number; x: number; y: number; x0: number; y0: number; value: number } | null = null;
  const sway = new Spring(0, 30, 4);
  let seen = 0;
  let fresh = 0;

  const lineY = (x: number) => {
    const u = clamp((x - W * 0.08) / (W * 0.84));
    const top = H * (0.36 - host.get("line.amount") * 0.14);
    return top + Math.sin(u * Math.PI) * H * 0.07;
  };
  const basket = () => ({ x: W * 0.12, y: H * 0.83 });
  const shirt = (i: number, n: number) => ({ x: W * (0.34 + (i * 0.56) / Math.max(1, n - 1)), y: H * 0.875 });

  const paint = (c: CanvasRenderingContext2D) => {
    const g = c.createLinearGradient(0, 0, 0, H * 0.75);
    g.addColorStop(0, "#2a2a5a");
    g.addColorStop(0.55, "#8a5078");
    g.addColorStop(1, "#f0a070");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    glow(c, W * 0.7, H * 0.72, H * 0.6, "#ffd090", 0.6);
    const r = rng(host.seed + 14);
    // backs of houses
    for (let x = -10; x < W; ) {
      const bw = W * (0.09 + r() * 0.12);
      const top = H * (0.5 + r() * 0.16);
      c.fillStyle = "#3a2440";
      c.beginPath();
      c.moveTo(x, H);
      c.lineTo(x, top);
      c.lineTo(x + bw / 2, top - H * 0.06 * r());
      c.lineTo(x + bw, top);
      c.lineTo(x + bw, H);
      c.fill();
      for (let k = 0; k < 4; k++) {
        c.fillStyle = r() < 0.35 ? "#ffc870" : "rgba(10,6,16,0.6)";
        c.fillRect(x + bw * (0.15 + (k % 2) * 0.45), top + H * (0.03 + Math.floor(k / 2) * 0.07), bw * 0.2, H * 0.04);
      }
      x += bw;
    }
    // fence
    for (let x = 0; x < W; x += 18) {
      c.fillStyle = r() < 0.5 ? "#4a2c30" : "#42262c";
      rounded(c, x, H * 0.72 + r() * 6, 16, H * 0.3, 6);
      c.fill();
    }
    const lawn = c.createLinearGradient(0, H * 0.79, 0, H);
    lawn.addColorStop(0, "#2a3a2c");
    lawn.addColorStop(1, "#0e1810");
    c.fillStyle = lawn;
    c.fillRect(0, H * 0.8, W, H * 0.2);
    c.strokeStyle = "rgba(120,170,110,0.45)";
    for (let i = 0; i < 380; i++) {
      const x = r() * W;
      const y = H * 0.81 + r() * H * 0.19;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (r() - 0.5) * 4, y - 3 - r() * 7);
      c.stroke();
    }
    grain(c, W, H, 88, 0.08);
    vignette(c, W, H, 0.5);
  };

  /** A garment whose hem is the shape of the word. */
  const garment = (c: CanvasRenderingContext2D, x: number, width: number, colour: string, a: number, kind: number, t: number, wind: number) => {
    const y = lineY(x + width / 2);
    const drop = H * (kind === 1 ? 0.27 : 0.18);
    c.save();
    c.translate(x + width / 2, y);
    c.rotate(Math.sin(t * 2.2 + kind) * 0.04 + wind * 0.25);
    c.globalAlpha = a;
    const g = c.createLinearGradient(-width / 2, 0, width / 2, drop);
    g.addColorStop(0, shade(colour, 0.25));
    g.addColorStop(1, shade(colour, -0.4));
    c.fillStyle = g;
    const hw = width / 2;
    const flap = Math.sin(t * 3 + x * 0.05) * 5 * (0.3 + Math.abs(wind) * 3);
    c.beginPath();
    if (kind === 0) {
      // a shirt
      c.moveTo(-hw * 0.55, 0);
      c.lineTo(hw * 0.55, 0);
      c.lineTo(hw, drop * 0.3);
      c.lineTo(hw * 0.68, drop * 0.45);
      c.lineTo(hw * 0.5, drop * 0.34);
      c.quadraticCurveTo(hw * 0.62, drop * 0.7, hw * 0.55 + flap, drop);
      c.quadraticCurveTo(0, drop * 0.9, -hw * 0.55 + flap, drop);
      c.quadraticCurveTo(-hw * 0.4, drop * 0.7, -hw * 0.5, drop * 0.34);
      c.lineTo(-hw * 0.68, drop * 0.45);
      c.lineTo(-hw, drop * 0.3);
    } else if (kind === 1) {
      // long johns
      c.moveTo(-hw * 0.5, 0);
      c.lineTo(hw * 0.5, 0);
      c.lineTo(hw * 0.55 + flap, drop);
      c.lineTo(hw * 0.16 + flap, drop);
      c.lineTo(0, drop * 0.45);
      c.lineTo(-hw * 0.16 + flap, drop);
      c.lineTo(-hw * 0.55 + flap, drop);
    } else {
      // a sheet
      c.moveTo(-hw, 0);
      c.lineTo(hw, 0);
      c.quadraticCurveTo(hw * 0.9, drop * 0.6, hw + flap, drop * 0.95);
      c.quadraticCurveTo(hw * 0.3, drop * 0.8 + flap, 0, drop);
      c.quadraticCurveTo(-hw * 0.4, drop * 0.82 - flap, -hw + flap, drop * 0.97);
      c.quadraticCurveTo(-hw * 0.9, drop * 0.55, -hw, 0);
    }
    c.closePath();
    c.fill();
    c.strokeStyle = alpha("#fff4e0", 0.45);
    c.lineWidth = 1;
    c.stroke();
    // pegs
    c.fillStyle = "#e0b070";
    for (const d of [-0.45, 0.45]) c.fillRect(hw * d - 2.5, -8, 5, 15);
    c.restore();
    c.globalAlpha = 1;
  };

  const onBasket = (x: number, y: number) => Math.abs(x - basket().x) < W * 0.08 && Math.abs(y - basket().y) < H * 0.12;
  const partAt = (x: number, y: number, f: DeepFrame) => f.parts.findIndex((_, i) => Math.abs(x - shirt(i, f.parts.length).x) < 30 && Math.abs(y - shirt(i, f.parts.length).y) < 28);
  const choose = (part: number) => host.set("line.who", part);

  /** The last throw stays out to dry for a while after it has gone quiet. */
  let hanging = 0;
  let linger = 0;

  return {
    draw(c, w, h, f) {
      W = w;
      H = h;
      c.drawImage(yard(w, h, c.getTransform().a, paint), 0, 0, w, h);
      const who = f.parts.find((p) => p.index === host.get("line.who"));
      const m = who ? f.meters(who.index) : null;
      const hung = m?.[0] ?? 0;
      const copies = Math.round(m?.[1] ?? 0);
      const singing = (m?.[2] ?? 0) > 0.5;
      const level = m?.[3] ?? 0;
      const word = m?.[5] ?? 0;
      if (hung !== seen) {
        seen = hung;
        fresh = 1;
      }
      fresh = Math.max(0, fresh - f.dt * 3);
      const wind = sway.step(Math.sin(f.t * 0.7) * 0.05 + level * 1.5 * Math.sin(f.t * 8), f.dt);

      // poles
      for (const x of [W * 0.08, W * 0.92]) {
        c.strokeStyle = "#2a1a18";
        c.lineWidth = 9;
        c.beginPath();
        c.moveTo(x, H * 0.86);
        c.lineTo(x, lineY(x) - 14);
        c.stroke();
        c.fillStyle = lit(c, x, lineY(x) - 14, 9, "#c8965a");
        c.beginPath();
        c.arc(x, lineY(x) - 14, 8, 0, TAU);
        c.fill();
      }
      c.strokeStyle = "#f0dcc0";
      c.lineWidth = 1.6;
      c.beginPath();
      for (let x = W * 0.08; x <= W * 0.92 + 1; x += W * 0.04) c.lineTo(x, lineY(x));
      c.stroke();

      const every = Math.round(host.get("line.every"));
      const gap = W * [0.085, 0.105, 0.128][every]!;
      const width = clamp(word * W * 0.3, W * 0.05, W * 0.13);
      const colour = who?.color ?? "#c8c0b0";
      if (copies > 0) {
        hanging = copies;
        linger = 1;
      } else linger = who ? Math.max(0, linger - f.dt / 5) : 0;
      if (linger > 0) {
        for (let k = Math.min(6, hanging - 1); k >= 0; k--) {
          const x = W * 0.13 + k * gap;
          const newest = copies > 0 && k === hanging - 1;
          garment(c, x, width * (1 - k * 0.06), shade(colour, -k * 0.07), clamp(Math.pow(0.8, k)) * (newest ? 1 : 0.85) * (copies > 0 ? 1 : linger * 0.7), Math.round(hung) % 3, f.t + k, wind);
          if (newest && level > 0.002) glow(c, x + width / 2, lineY(x) + H * 0.09, width, "#fff0d0", clamp(level * 6) * 0.45);
        }
      } else {
        // one forgotten sock
        const x = W * 0.66;
        c.save();
        c.translate(x, lineY(x));
        c.rotate(wind * 0.6 + 0.08);
        c.fillStyle = "#d8d0c0";
        rounded(c, -7, 0, 14, 34, 6);
        c.fill();
        rounded(c, -7, 24, 26, 13, 6);
        c.fill();
        c.fillStyle = "#b0404c";
        c.fillRect(-7, 4, 14, 4);
        c.fillRect(-7, 11, 14, 3);
        c.restore();
      }

      // the basket: whose words
      const b = basket();
      shadow(c, b.x, b.y + H * 0.07, W * 0.09, H * 0.02, 0.6);
      if (who) {
        const hop = clamp(who.level * 4) * 10;
        c.fillStyle = lit(c, b.x, b.y - 14, 36, who.color);
        rounded(c, b.x - 30, b.y - 26 - hop, 60, 30, 12);
        c.fill();
      }
      c.fillStyle = lit(c, b.x, b.y, W * 0.08, "#a8743c");
      c.beginPath();
      c.moveTo(b.x - W * 0.065, b.y - 8);
      c.lineTo(b.x + W * 0.065, b.y - 8);
      c.lineTo(b.x + W * 0.048, b.y + H * 0.07);
      c.lineTo(b.x - W * 0.048, b.y + H * 0.07);
      c.closePath();
      c.fill();
      c.strokeStyle = "rgba(60,30,10,0.7)";
      c.lineWidth = 2;
      for (let y = b.y; y < b.y + H * 0.065; y += 7) {
        c.beginPath();
        c.moveTo(b.x - W * 0.06, y);
        c.quadraticCurveTo(b.x, y + 4, b.x + W * 0.06, y);
        c.stroke();
      }
      words(c, who ? who.name : "a part here", b.x, b.y + H * 0.105, 12, "#f8e8d0");
      f.parts.forEach((p, i) => {
        if (drag?.part === p.index) return;
        const s = shirt(i, f.parts.length);
        c.fillStyle = alpha(p.color, p.index === who?.index ? 0.28 : 0.92);
        rounded(c, s.x - 20, s.y - 14 - clamp(p.level * 4) * 4, 40, 24, 9);
        c.fill();
        words(c, p.name, s.x, s.y + 24, 11, "#f8e8d0");
      });
      // peg spacing
      for (let i = 0; i < 3; i++) {
        const x = W * (0.42 + i * 0.09);
        const on = every === i;
        c.fillStyle = on ? "#ffd890" : "rgba(255,235,200,0.18)";
        rounded(c, x - 27, H * 0.155, 54, 22, 11);
        c.fill();
        words(c, EVERY[i]!, x, H * 0.155 + 11, 12, on ? "#3a1c10" : "#f8e8d0");
      }
      if (drag?.what === "part") {
        const p = f.parts.find((q) => q.index === drag!.part);
        if (p) {
          c.fillStyle = p.color;
          rounded(c, drag.x - 22, drag.y - 14, 44, 28, 10);
          c.fill();
        }
      }
      words(c, !who ? "Put somebody's words in the basket." : copies ? "Hung out to dry." : singing ? "They're still talking." : linger > 0 ? "Hung out to dry." : "Waiting for the end of a phrase.", W / 2, H * 0.085, Math.max(13, Math.min(19, W / 42)), "#fff0dc");
      if (fresh > 0) glow(c, W * 0.13 + width / 2, lineY(W * 0.13), W * 0.1, "#fff4d0", fresh * 0.8);
    },

    pointer(kind, x, y, f) {
      const n = partAt(x, y, f);
      const onLine = Math.abs(y - lineY(x)) < H * 0.07 && x > W * 0.05 && x < W * 0.95;
      const peg = y > H * 0.14 && y < H * 0.215 ? [0, 1, 2].find((i) => Math.abs(x - W * (0.42 + i * 0.09)) < 28) : undefined;
      if (kind === "down") {
        if (peg !== undefined) host.set("line.every", peg);
        else if (n >= 0) drag = { what: "part", part: f.parts[n]!.index, x, y, x0: x, y0: y, value: 0 };
        else if (onBasket(x, y)) choose(-1);
        else if (onLine) drag = { what: "pole", part: -1, x, y, x0: x, y0: y, value: host.get("line.amount") };
        else return false;
        return true;
      }
      if (kind === "move" && drag) {
        drag.x = x;
        drag.y = y;
        if (drag.what === "pole") host.set("line.amount", clamp(mix(drag.value, drag.value + (drag.y0 - y) / (H * 0.18), 1)));
        return true;
      }
      if (kind === "up" && drag) {
        if (drag.what === "part" && (Math.hypot(x - drag.x0, y - drag.y0) < 6 || onBasket(x, y))) choose(drag.part);
        drag = null;
        return true;
      }
      return n >= 0 || onLine || peg !== undefined || onBasket(x, y);
    },

    key(key, down, f) {
      if (!down) return false;
      const n = f.parts.length;
      if ((key === "ArrowLeft" || key === "ArrowRight") && n) {
        const at = f.parts.findIndex((p) => p.index === host.get("line.who"));
        choose(f.parts[at < 0 ? 0 : (at + (key === "ArrowRight" ? 1 : n - 1)) % n]!.index);
      } else if (key === "ArrowUp") host.set("line.amount", clamp(host.get("line.amount") + 0.1));
      else if (key === "ArrowDown") host.set("line.amount", clamp(host.get("line.amount") - 0.1));
      else if (key === "Enter" || key === " ") host.set("line.every", (Math.round(host.get("line.every")) + 1) % 3);
      else if (key === "Delete" || key === "Backspace") choose(-1);
      else return false;
      return true;
    },

    say(f) {
      const who = f.parts.find((p) => p.index === host.get("line.who"));
      if (!who) return "Untouched. Choose a part and the last word of each of its phrases will echo into the gap.";
      const m = f.meters(who.index);
      if ((m?.[1] ?? 0) > 0) return `Echoing the last word from ${who.name} on the grid, each copy quieter and duller, until they start again.`;
      return `Following ${who.name} for the end of a phrase. Nothing is added while they are still going.`;
    },
  };
};
