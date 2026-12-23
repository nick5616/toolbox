/**
 * Séance's picture: a round table under one hanging lamp. Pull the lamp's chain
 * and the room goes dark; as it does, whatever the song was hiding stands up
 * out of the table in four veils (low to high), only as solid as that residue
 * is loud. Rap the table to ask who's there: the veils keep a face for a while.
 */
import { alpha, blob, clamp, fibres, glow, grain, layer, lit, mix, rng, rounded, shade, shadow, Spring, TAU, vignette, words } from "./kit";
import type { DeepFrame, MakeScene } from "./types";

const VEILS = ["#9fd8c8", "#b8c4f0", "#e0d0f0", "#f4f0e0"];

export const seanceScene: MakeScene = (host) => {
  const room = layer();
  let W = 1;
  let H = 1;
  let drag: { x0: number; y0: number; value: number; moved: boolean } | null = null;
  let rap = 0;
  const veil = [new Spring(0, 30, 8), new Spring(0, 40, 9), new Spring(0, 55, 10), new Spring(0, 70, 11)];
  const plan = new Spring(0, 14, 6);
  const chain = new Spring(0, 90, 7);

  const table = () => ({ x: W * 0.5, y: H * 0.74, rx: Math.min(W * 0.36, H * 0.9), ry: H * 0.17 });
  const lamp = () => ({ x: W * 0.5, y: H * 0.17 });
  const pull = () => ({ x: W * 0.5 + Math.min(W * 0.11, H * 0.22), y: H * (0.2 + 0.2 * host.get("seance.dim")) });

  const paint = (c: CanvasRenderingContext2D) => {
    c.fillStyle = "#0d1512";
    c.fillRect(0, 0, W, H);
    for (let x = 0; x < W; x += 34) {
      c.fillStyle = x % 68 ? "#14231d" : "#111d19";
      c.fillRect(x, 0, 34, H);
      c.fillStyle = "rgba(180,150,90,0.12)";
      c.fillRect(x + 16, 0, 2, H);
    }
    // portraits of people who would rather not say
    const r = rng(host.seed + 6);
    for (const [px, py, s] of [[0.12, 0.2, 1], [0.21, 0.36, 0.7], [0.84, 0.24, 0.9], [0.93, 0.42, 0.65]] as const) {
      const w = W * 0.07 * s;
      const h = H * 0.22 * s;
      c.fillStyle = "#6a5228";
      c.beginPath();
      c.ellipse(W * px, H * py, w * 0.62, h * 0.58, 0, 0, TAU);
      c.fill();
      c.fillStyle = "#2c3a34";
      c.beginPath();
      c.ellipse(W * px, H * py, w * 0.5, h * 0.47, 0, 0, TAU);
      c.fill();
      c.fillStyle = "#0a100e";
      blob(c, W * px, H * py - h * 0.08, w * 0.2, h * 0.17, 3 + r() * 90, 0.1);
      c.fill();
      blob(c, W * px, H * py + h * 0.27, w * 0.36, h * 0.18, 5 + r() * 90, 0.1);
      c.fill();
    }
    const floor = c.createLinearGradient(0, H * 0.72, 0, H);
    floor.addColorStop(0, "#130d0a");
    floor.addColorStop(1, "#050403");
    c.fillStyle = floor;
    c.fillRect(0, H * 0.82, W, H * 0.18);
    grain(c, W, H, 61, 0.1);
  };

  const onTable = (x: number, y: number) => {
    const t = table();
    return ((x - t.x) / t.rx) ** 2 + ((y - t.y) / (t.ry * 1.2)) ** 2 < 1;
  };
  const ask = () => {
    host.fire("seance!ask");
    rap = 1;
  };

  const candle = (c: CanvasRenderingContext2D, x: number, y: number, s: number, f: DeepFrame, seed: number, dim: number) => {
    shadow(c, x, y + 2, s * 1.4, s * 0.35, 0.6);
    c.fillStyle = lit(c, x, y - s, s * 1.2, "#d8ccae");
    rounded(c, x - s * 0.28, y - s * 1.6, s * 0.56, s * 1.6, s * 0.12);
    c.fill();
    const wob = Math.sin(f.t * 7 + seed) * 0.12 + Math.sin(f.t * 13.7 + seed * 2) * 0.07 + clamp(f.master * 2) * 0.3 * Math.sin(f.t * 23 + seed);
    const fh = s * (0.85 + clamp(f.master * 2.5) * 0.5);
    glow(c, x, y - s * 2, s * (6 + dim * 4), "#ff9a3c", 0.16 + dim * 0.2);
    const g = c.createLinearGradient(x, y - s * 1.7, x, y - s * 1.7 - fh);
    g.addColorStop(0, "rgba(90,130,255,0.9)");
    g.addColorStop(0.3, "#ffd27a");
    g.addColorStop(1, "rgba(255,120,40,0.1)");
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(x, y - s * 1.6);
    c.bezierCurveTo(x - s * 0.34, y - s * 1.8, x - s * 0.1 + wob * s, y - s * 1.6 - fh * 0.6, x + wob * s * 1.6, y - s * 1.7 - fh);
    c.bezierCurveTo(x + s * 0.2 + wob * s * 0.4, y - s * 1.6 - fh * 0.5, x + s * 0.34, y - s * 1.8, x, y - s * 1.6);
    c.fill();
  };

  return {
    draw(c, w, h, f) {
      W = w;
      H = h;
      c.drawImage(room(w, h, c.getTransform().a, paint), 0, 0, w, h);
      const dim = host.get("seance.dim");
      const m = f.meters();
      const answering = m?.[6] ?? 0;
      const t = table();
      const l = lamp();
      rap = Math.max(0, rap - f.dt * 1.5);

      // lamplight: everything it shows disappears as the chain comes down
      if (dim < 0.99) {
        glow(c, l.x, l.y + H * 0.18, H * 0.95, "#ffc56e", (1 - dim) * 0.36);
        const cone = c.createLinearGradient(0, l.y, 0, t.y);
        cone.addColorStop(0, alpha("#ffdca0", (1 - dim) * 0.2));
        cone.addColorStop(1, alpha("#ffdca0", 0));
        c.fillStyle = cone;
        c.beginPath();
        c.moveTo(l.x - W * 0.05, l.y);
        c.lineTo(l.x + W * 0.05, l.y);
        c.lineTo(t.x + t.rx, t.y);
        c.lineTo(t.x - t.rx, t.y);
        c.fill();
      }
      c.fillStyle = `rgba(2,5,8,${(dim * 0.6).toFixed(3)})`;
      c.fillRect(0, 0, W, H);

      // the table: green cloth, fringe, letters round the edge
      shadow(c, t.x, t.y + t.ry * 1.5, t.rx * 1.05, t.ry * 0.5, 0.7);
      const skirt = c.createLinearGradient(t.x - t.rx, 0, t.x + t.rx, 0);
      skirt.addColorStop(0, "#09130f");
      skirt.addColorStop(0.45, shade("#1d4a3a", -dim * 0.55));
      skirt.addColorStop(1, "#08100d");
      c.fillStyle = skirt;
      c.beginPath();
      c.ellipse(t.x, t.y, t.rx, t.ry, 0, 0, Math.PI);
      c.lineTo(t.x - t.rx * 0.92, t.y + t.ry * 1.45);
      for (let i = 0; i <= 14; i++) c.quadraticCurveTo(t.x - t.rx * 0.92 + ((i - 0.5) * t.rx * 1.84) / 14, t.y + t.ry * (1.85 + (i & 1) * 0.1), t.x - t.rx * 0.92 + (i * t.rx * 1.84) / 14, t.y + t.ry * 1.5);
      c.closePath();
      c.fill();
      c.fillStyle = shade("#245a46", -dim * 0.5);
      c.beginPath();
      c.ellipse(t.x, t.y, t.rx, t.ry, 0, 0, TAU);
      c.fill();
      c.strokeStyle = alpha("#d8b25a", 0.75 - dim * 0.3);
      c.lineWidth = 1.5;
      c.beginPath();
      c.ellipse(t.x, t.y, t.rx * 0.93, t.ry * 0.9, 0, 0, TAU);
      c.stroke();
      const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      for (let i = 0; i < 26; i++) {
        const a = Math.PI * 0.08 + (i / 25) * Math.PI * 0.84;
        words(c, letters[i]!, t.x - Math.cos(a) * t.rx * 0.82, t.y + Math.sin(a) * t.ry * 0.74, Math.max(8, t.rx * 0.04), alpha("#f0d890", 0.8 - dim * 0.25), "center", "ui-serif, Georgia, serif", false);
      }
      fibres(c, t.x - t.rx * 0.7, t.y - t.ry * 0.6, t.rx * 1.4, t.ry * 1.1, 6, "#0a1a14", 40);

      // the veils: each as solid as its band of the residue
      c.save();
      c.globalCompositeOperation = "screen";
      for (let i = 0; i < 4; i++) {
        const v = veil[i]!.step(clamp(Math.sqrt(m?.[2 + i] ?? 0) * [0.5, 0.8, 1.2, 2][i]!), f.dt);
        if (v < 0.02) continue;
        const x = t.x + (i - 1.5) * t.rx * 0.36 + Math.sin(f.t * (0.4 + i * 0.13) + i * 2) * t.rx * 0.07;
        const tall = H * (0.22 + v * 0.38);
        const top = t.y - tall;
        const wide = t.rx * (0.1 + v * 0.07);
        const g = c.createLinearGradient(x, top, x, t.y);
        g.addColorStop(0, alpha(VEILS[i]!, clamp(0.2 + v * 0.75)));
        g.addColorStop(1, alpha(VEILS[i]!, 0));
        for (let k = 0; k < 3; k++) {
          const sway = Math.sin(f.t * (1.1 + k * 0.3) + i + k * 2) * wide * 0.35;
          c.fillStyle = g;
          c.globalAlpha = 0.45;
          c.beginPath();
          c.moveTo(x + sway * 0.3, top);
          c.bezierCurveTo(x + wide * (0.9 + k * 0.2) + sway, top + tall * 0.05, x + wide * 0.4 - sway, top + tall * 0.55, x + wide * (1.2 - k * 0.2) + sway, t.y);
          c.lineTo(x - wide * (1.1 - k * 0.15) - sway, t.y);
          c.bezierCurveTo(x - wide * 0.3 + sway, top + tall * 0.55, x - wide * (0.9 + k * 0.2) + sway, top + tall * 0.05, x + sway * 0.3, top);
          c.fill();
        }
        c.globalAlpha = 1;
        // a face, when pressed
        const face = clamp(answering * 1.4 + (v - 0.6));
        if (face > 0.02) {
          c.globalCompositeOperation = "source-over";
          c.fillStyle = `rgba(3,8,10,${(face * 0.85).toFixed(3)})`;
          const fy = top + tall * 0.2;
          for (const d of [-1, 1]) {
            c.beginPath();
            c.ellipse(x + d * wide * 0.32, fy, wide * 0.13, wide * (0.2 + i * 0.02), d * 0.2, 0, TAU);
            c.fill();
          }
          c.beginPath();
          c.ellipse(x, fy + wide * 0.7, wide * 0.12, wide * (0.1 + v * 0.3), 0, 0, TAU);
          c.fill();
          c.globalCompositeOperation = "screen";
        }
      }
      c.restore();

      // the planchette goes where the residue is
      const bands = [0, 1, 2, 3].map((i) => m?.[2 + i] ?? 0);
      const sum = bands.reduce((a, b) => a + b, 0);
      const lean = sum > 0.002 ? bands.reduce((a, b, i) => a + b * (i - 1.5), 0) / sum / 1.5 : 0;
      const px = t.x + plan.step(lean, f.dt) * t.rx * 0.55;
      const py = t.y + t.ry * 0.12 + Math.sin(f.t * 2.3) * dim * 2 - rap * 4;
      shadow(c, px + 3, py + 8, 30, 8, 0.6);
      c.fillStyle = lit(c, px, py, 34, "#8a5a30");
      c.beginPath();
      c.moveTo(px, py + 17);
      c.bezierCurveTo(px - 44, py + 6, px - 22, py - 20, px, py - 11);
      c.bezierCurveTo(px + 22, py - 20, px + 44, py + 6, px, py + 17);
      c.fill();
      c.fillStyle = alpha("#cfe8ff", 0.35 + clamp(sum * 3) * 0.6);
      c.beginPath();
      c.ellipse(px, py - 1, 7, 5.5, 0, 0, TAU);
      c.fill();
      if (rap > 0) {
        c.strokeStyle = alpha("#ffe6a0", rap);
        c.lineWidth = 2;
        c.beginPath();
        c.ellipse(t.x, t.y, t.rx * (1 - rap) * 0.9, t.ry * (1 - rap) * 0.9, 0, 0, TAU);
        c.stroke();
      }

      candle(c, t.x - t.rx * 0.62, t.y - t.ry * 0.18, H * 0.045, f, 1, dim);
      candle(c, t.x + t.rx * 0.62, t.y - t.ry * 0.18, H * 0.045, f, 4, dim);
      candle(c, t.x + t.rx * 0.45, t.y - t.ry * 0.62, H * 0.033, f, 9, dim);

      // the lamp, and its chain
      c.strokeStyle = "#3a3020";
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(l.x, 0);
      c.lineTo(l.x, l.y - H * 0.06);
      c.stroke();
      const shadeG = c.createLinearGradient(l.x - W * 0.1, 0, l.x + W * 0.1, 0);
      shadeG.addColorStop(0, "#3a1520");
      shadeG.addColorStop(0.45, shade("#9a3a4a", -dim * 0.6));
      shadeG.addColorStop(1, "#2a0c14");
      c.fillStyle = shadeG;
      const lw = Math.min(W * 0.09, H * 0.18);
      c.beginPath();
      c.moveTo(l.x - lw * 0.4, l.y - H * 0.07);
      c.quadraticCurveTo(l.x, l.y - H * 0.11, l.x + lw * 0.4, l.y - H * 0.07);
      c.lineTo(l.x + lw, l.y + H * 0.015);
      c.quadraticCurveTo(l.x, l.y + H * 0.05, l.x - lw, l.y + H * 0.015);
      c.fill();
      for (let i = 0; i <= 16; i++) {
        const x = l.x - lw + (i / 16) * lw * 2;
        const y = l.y + H * 0.015 + Math.sin((i / 16) * Math.PI) * H * 0.018;
        c.strokeStyle = alpha("#d8a860", 0.85 - dim * 0.4);
        c.lineWidth = 1.4;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + Math.sin(f.t * 3 + i) * 1.5 * clamp(f.master * 4), y + H * 0.028);
        c.stroke();
      }
      glow(c, l.x, l.y + H * 0.03, lw * 1.2, "#ffdca0", (1 - dim) * 0.7);
      const p = pull();
      const sway = chain.step(drag ? 0 : Math.sin(f.t) * 2, f.dt);
      c.fillStyle = "#c8a45c";
      for (let y = l.y; y < p.y; y += 6) {
        c.beginPath();
        c.arc(p.x + (sway * (y - l.y)) / Math.max(1, p.y - l.y), y, 1.7, 0, TAU);
        c.fill();
      }
      c.fillStyle = lit(c, p.x + sway, p.y + 8, 12, "#c8a45c");
      blob(c, p.x + sway, p.y + 8, 6, 10, 3, 0.03);
      c.fill();
      glow(c, p.x + sway, p.y + 8, 24, "#ffe6a0", 0.25);
      words(c, "lights", p.x + 30, p.y + 8, 12, "rgba(240,225,190,0.8)", "left");

      vignette(c, W, H, 0.55 + dim * 0.25);
      words(c, dim < 0.02 ? "Pull the chain." : dim < 0.6 ? "Lower." : sum < 0.004 ? "Nobody yet." : answering > 0.1 ? "Somebody keeps talking." : "Who's there?", W * 0.2, H * 0.09, Math.max(13, Math.min(19, W / 42)), "#dfe8d8");
    },

    pointer(kind, x, y) {
      const p = pull();
      const onChain = Math.abs(x - p.x) < 26 && y > lamp().y - 10 && y < p.y + 34;
      const onLamp = Math.hypot(x - lamp().x, y - lamp().y) < H * 0.12;
      if (kind === "down") {
        if (onChain || onLamp) {
          drag = { x0: x, y0: y, value: host.get("seance.dim"), moved: false };
          return true;
        }
        if (onTable(x, y)) {
          ask();
          return true;
        }
        return false;
      }
      if (kind === "move" && drag) {
        if (Math.abs(y - drag.y0) > 4) drag.moved = true;
        host.set("seance.dim", clamp(drag.value + (y - drag.y0) / (H * 0.35)));
        return true;
      }
      if (kind === "up" && drag) {
        // a tap on the chain flips the lights
        if (!drag.moved) host.set("seance.dim", host.get("seance.dim") > 0.5 ? 0 : 1);
        drag = null;
        return true;
      }
      return onChain || onLamp || onTable(x, y);
    },

    key(key, down) {
      if (!down) return false;
      if (key === "ArrowDown") host.set("seance.dim", clamp(host.get("seance.dim") + 0.1));
      else if (key === "ArrowUp") host.set("seance.dim", clamp(host.get("seance.dim") - 0.1));
      else if (key === "Enter" || key === " ") ask();
      else return false;
      return true;
    },

    say(f) {
      const dim = host.get("seance.dim");
      if (dim < 0.02) return "Lights up: the song passes through untouched.";
      const m = f.meters();
      const heard = m ? m[2]! + m[3]! + m[4]! + m[5]! : 0;
      return `${Math.round(mix(0, 100, dim))}% dark: the loud parts are taken away; you hear tails, breaths and room, lifted${heard < 0.004 ? " (nothing is hiding right now)" : ""}.`;
    },
  };
};
