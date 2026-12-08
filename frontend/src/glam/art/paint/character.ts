/** Characters, creatures, patterns and seasonal designs (SPEC §5.5), in canonical UV. */
import {
  F, alpha, bothSides, disc, fillPoly, heartAt, paint, shade, soft, sparkleAt, strokeCurve, strokeLine,
  type Brush, type UV,
} from "./uvkit";
import { mixHex } from "../kit";

const TAU = Math.PI * 2;

/** An ellipse (UV) with radial soft edge as a clip/mask factor 0..1 (1 at the centre). */
function edge(p: UV, c: UV, rx: number, ry: number): number {
  return Math.max(0, 1 - Math.hypot((p[0] - c[0]) / rx, (p[1] - c[1]) / ry));
}

export const mermaidScales = paint({
  id: "mermaid-scales", label: "Mermaid scales", group: "Creatures", defaults: ["#7fe3d6", "#b79cff"],
  draw(b, c) {
    // Temples and cheekbones only (QA: a wider patch reached the nose and the mouth).
    const pitch = 0.03;
    const cy = 0.56;
    for (const cx of [0.19, 0.81]) {
      for (let row = -5; row <= 5; row++) {
        for (let col = -5; col <= 5; col++) {
          const p: UV = [cx + col * pitch + (row % 2 ? pitch / 2 : 0), cy + row * pitch * 0.62];
          const k = edge(p, [cx, cy], 0.12, 0.1);
          if (k <= 0) continue;
          const [x, y] = b.at(p);
          const r = b.len(pitch * 0.62);
          const col1 = mixHex(c[0] as string, c[1] as string, Math.min(1, Math.max(0, (p[0] - cx) / 0.35 + 0.5 + row * 0.04)));
          const g = b.ctx.createRadialGradient(x, y + r * 0.2, r * 0.1, x, y, r);
          g.addColorStop(0, alpha(shade(col1, 0.35), 0.85 * Math.min(1, k * 2.4)));
          g.addColorStop(1, alpha(col1, 0.8 * Math.min(1, k * 2.4)));
          b.ctx.fillStyle = g;
          b.ctx.beginPath();
          b.ctx.arc(x, y, r, 0, Math.PI);
          b.ctx.lineTo(x - r, y - r * 0.6);
          b.ctx.lineTo(x + r, y - r * 0.6);
          b.ctx.fill();
          b.ctx.strokeStyle = alpha("#ffffff", 0.6 * Math.min(1, k * 2.4));
          b.ctx.lineWidth = b.len(0.0018);
          b.ctx.beginPath();
          b.ctx.arc(x, y, r, 0.1, Math.PI - 0.1);
          b.ctx.stroke();
        }
      }
    }
  },
});

export const galaxyCheeks = paint({
  id: "galaxy-cheeks", label: "Galaxy cheeks", group: "Sky", defaults: ["#6a4cff", "#ff6fcf", "#35d4ff"],
  draw(b, c) {
    for (const cx of [0.28, 0.72]) {
      soft(b, [cx, 0.46], 0.16, 0.12, c[0] as string, 0.65, 0.3);
      soft(b, [cx + 0.03 * (cx < 0.5 ? 1 : -1), 0.43], 0.1, 0.07, c[1] as string, 0.6, -0.4);
      soft(b, [cx - 0.04 * (cx < 0.5 ? 1 : -1), 0.5], 0.08, 0.06, c[2] as string, 0.55, 0.6);
      for (let i = 0; i < 40; i++) {
        const a = b.rand() * TAU, r = Math.sqrt(b.rand());
        const p: UV = [cx + Math.cos(a) * r * 0.15, 0.46 + Math.sin(a) * r * 0.11];
        disc(b, p, 0.0018 + b.rand() * 0.0022, "#ffffff", 0.5 + b.rand() * 0.5);
      }
      sparkleAt(b, [cx + 0.03, 0.5], 0.016, "#ffffff", 0.95);
      sparkleAt(b, [cx - 0.05, 0.42], 0.011, "#ffffff", 0.85);
    }
  },
});

export const tigerStripes = paint({
  id: "tiger-stripes", label: "Tiger stripes", group: "Creatures", defaults: ["#2c1b2e"],
  draw(b, c) {
    bothSides(b, (_s, m) => {
      const wedge = (y0: number, x0: number, x1: number, y1: number, w: number) =>
        fillPoly(b, [m([x0, y0 + w]), m([x1, y1]), m([x0, y0 - w])], c[0] as string, 0.88);
      wedge(0.5, 0.06, 0.22, 0.49, 0.022);
      wedge(0.43, 0.07, 0.25, 0.42, 0.02);
      wedge(0.36, 0.1, 0.25, 0.35, 0.017);
      wedge(0.58, 0.07, 0.2, 0.57, 0.016);
      fillPoly(b, [m([0.4, 0.86]), m([0.44, 0.74]), m([0.42, 0.86])], c[0] as string, 0.88);
      fillPoly(b, [m([0.32, 0.84]), m([0.37, 0.76]), m([0.36, 0.85])], c[0] as string, 0.88);
    });
    fillPoly(b, [[0.5, 0.9], [0.48, 0.76], [0.52, 0.76]], c[0] as string, 0.88);
  },
});

export const catFace = paint({
  id: "cat-face", label: "Cat face", group: "Creatures", defaults: ["#3a2b3f", "#ff7fa3"],
  draw(b, c) {
    const [nx, ny] = b.at(F.noseTip);
    const s = b.len(0.03);
    const ctx = b.ctx;
    ctx.fillStyle = c[1] as string;
    ctx.beginPath();
    ctx.moveTo(nx - s, ny - s * 0.9);
    ctx.quadraticCurveTo(nx, ny - s * 1.15, nx + s, ny - s * 0.9);
    ctx.quadraticCurveTo(nx + s * 0.9, ny + s * 0.1, nx, ny + s * 0.7);
    ctx.quadraticCurveTo(nx - s * 0.9, ny + s * 0.1, nx - s, ny - s * 0.9);
    ctx.fill();
    disc(b, [F.noseTip[0] - 0.008, F.noseTip[1] + 0.022], 0.006, "#ffffff", 0.7);
    bothSides(b, (_s, m) => {
      for (const [dx, dy] of [[0.42, 0.405], [0.39, 0.38], [0.44, 0.375]] as UV[]) disc(b, m([dx, dy]), 0.005, c[0] as string, 0.85);
      strokeCurve(b, [m([0.4, 0.44]), m([0.28, 0.455]), m([0.14, 0.44])], c[0] as string, 0.0042, 0.9);
      strokeCurve(b, [m([0.4, 0.41]), m([0.28, 0.4]), m([0.15, 0.37])], c[0] as string, 0.0042, 0.9);
      strokeCurve(b, [m([0.4, 0.38]), m([0.3, 0.34]), m([0.19, 0.31])], c[0] as string, 0.0042, 0.9);
    });
    strokeCurve(b, [[0.5, 0.43], [0.5, 0.38], [0.45, 0.35]], c[0] as string, 0.005, 0.9);
    strokeCurve(b, [[0.5, 0.38], [0.55, 0.35]], c[0] as string, 0.005, 0.9);
  },
});

export const skeleton = paint({
  id: "skeleton", label: "Skeleton", group: "Costumes", defaults: ["#fbfaf5", "#26202c"],
  draw(b, c) {
    soft(b, [0.5, 0.5], 0.5, 0.46, c[0] as string, 0.62);
    for (const e of [F.eyeR, F.eyeL]) {
      soft(b, e, 0.105, 0.085, c[1] as string, 0.95);
      soft(b, e, 0.07, 0.057, c[1] as string, 0.5);
    }
    // nose: an upside-down heart
    const n: UV = [0.5, F.noseTip[1] + 0.012];
    heartAt(b, [n[0], n[1] - 0.004], 0.022, c[1] as string, 0.9);
    // teeth across the mouth
    strokeLine(b, [[0.32, F.mouth[1]], [0.68, F.mouth[1]]], c[1] as string, 0.0045, 0.9);
    for (let i = 0; i < 9; i++) {
      const x = 0.33 + i * 0.0425;
      strokeLine(b, [[x, F.mouth[1] + 0.034], [x, F.mouth[1] - 0.034]], c[1] as string, 0.004, 0.9);
    }
    bothSides(b, (_s, m) => {
      strokeCurve(b, [m([0.2, 0.46]), m([0.28, 0.4]), m([0.36, 0.38])], c[1] as string, 0.006, 0.35);
    });
  },
});

export const sugarFlowers = paint({
  id: "sugar-flowers", label: "Sugar flowers", group: "Costumes", defaults: ["#ff7fb0", "#7fd4ff", "#ffd75e"],
  draw(b, c) {
    const flower = (p: UV, r: number, col: string) => {
      for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6;
        disc(b, [p[0] + Math.cos(a) * r * 0.62, p[1] - Math.sin(a) * r * 0.62], r * 0.4, col, 0.95);
      }
      disc(b, p, r * 0.34, c[2] as string, 1);
      disc(b, p, r * 0.15, "#ffffff", 0.9);
    };
    bothSides(b, (_s, m) => {
      flower(m([0.3, 0.84]), 0.04, c[0] as string);
      flower(m([0.17, 0.7]), 0.03, c[1] as string);
      flower(m([0.16, 0.5]), 0.024, c[0] as string);
      flower(m([0.31, 0.3]), 0.026, c[1] as string);
      for (let i = 0; i < 8; i++) {
        const a = Math.PI * (0.1 + i * 0.12);
        disc(b, m([F.eyeR[0] - Math.cos(a) * 0.11, F.eyeR[1] - Math.sin(a) * 0.1]), 0.004, i % 2 ? (c[1] as string) : (c[0] as string), 0.95);
      }
    });
    flower([0.5, 0.86], 0.036, c[0] as string);
    disc(b, [0.5, 0.74], 0.006, c[1] as string);
    disc(b, [0.5, 0.7], 0.005, c[0] as string);
  },
});

export const rainbowCheeks = paint({
  id: "rainbow-cheeks", label: "Rainbow cheeks", group: "Sky", defaults: ["#ff6b8b", "#ffd75e", "#6fc7ff"],
  draw(b, c) {
    const bands = [c[0] as string, mixHex(c[0] as string, c[1] as string, 0.5), c[1] as string, mixHex(c[1] as string, c[2] as string, 0.5), c[2] as string];
    bothSides(b, (_s, m) => {
      const [x, y] = b.at(m([0.28, 0.4]));
      bands.forEach((col, i) => {
        b.ctx.strokeStyle = alpha(col, 0.85);
        b.ctx.lineWidth = b.len(0.021);
        b.ctx.beginPath();
        b.ctx.arc(x, y, b.len(0.13 - i * 0.021), Math.PI, TAU);
        b.ctx.stroke();
      });
      for (const dx of [-0.115, 0.115]) soft(b, m([0.28 + dx, 0.4]), 0.05, 0.03, "#ffffff", 0.85);
    });
  },
});

function branch(b: Brush, p: UV, ang: number, len: number, depth: number, color: string): void {
  if (depth <= 0 || len < 0.008) return;
  const q: UV = [p[0] + Math.cos(ang) * len, p[1] - Math.sin(ang) * len];
  strokeLine(b, [p, q], color, 0.0028 + depth * 0.0012, 0.5 + depth * 0.12);
  branch(b, q, ang + 0.55, len * 0.6, depth - 1, color);
  branch(b, q, ang - 0.55, len * 0.6, depth - 1, color);
  if (depth > 2) branch(b, q, ang + (b.rand() - 0.5) * 0.3, len * 0.72, depth - 1, color);
}

export const frostLace = paint({
  id: "frost-lace", label: "Frost lace", group: "Seasons", defaults: ["#d4f1ff", "#ffffff"],
  draw(b, c) {
    bothSides(b, (_s, m) => {
      const dir = (a: number) => (m([0, 0])[0] === 0 ? a : Math.PI - a);
      branch(b, m([0.08, 0.6]), dir(0.2), 0.1, 4, c[0] as string);
      branch(b, m([0.1, 0.4]), dir(-0.2), 0.1, 4, c[0] as string);
      branch(b, m([0.25, 0.9]), dir(-1.1), 0.08, 3, c[0] as string);
      branch(b, m([0.16, 0.2]), dir(0.5), 0.09, 3, c[0] as string);
      for (const p of [[0.2, 0.62], [0.18, 0.4], [0.3, 0.82]] as UV[]) sparkleAt(b, m(p), 0.012, c[1] as string, 0.95);
    });
  },
});

export const warStripes = paint({
  id: "war-stripes", label: "War stripes", group: "Costumes", defaults: ["#e04b4b", "#ffffff"],
  draw(b, c) {
    bothSides(b, (_s, m) => {
      for (let i = 0; i < 3; i++) {
        const y = 0.52 - i * 0.075;
        strokeLine(b, [m([0.1 + i * 0.02, y - 0.03]), m([0.34 + i * 0.01, y + 0.03])], c[0] as string, 0.026, 0.9);
        strokeLine(b, [m([0.12 + i * 0.02, y + 0.012]), m([0.31 + i * 0.01, y + 0.058])], c[1] as string, 0.008, 0.85);
      }
    });
    strokeLine(b, [[0.5, 0.9], [0.5, 0.7]], c[0] as string, 0.022, 0.9);
  },
});

export const dragonScales = paint({
  id: "dragon-scales", label: "Dragon scales", group: "Creatures", defaults: ["#4fb36b", "#f2c94c"],
  draw(b, c) {
    const pitch = 0.045;
    for (const cx of [0.15, 0.85]) {
      for (let row = -5; row <= 5; row++) {
        for (let col = -4; col <= 4; col++) {
          const p: UV = [cx + col * pitch + (row % 2 ? pitch / 2 : 0), 0.56 + row * pitch * 0.6];
          const k = edge(p, [cx, 0.56], 0.13, 0.2);
          if (k <= 0) continue;
          const a = Math.min(1, k * 2.6);
          const [x, y] = b.at(p);
          const r = b.len(pitch * 0.58);
          b.ctx.fillStyle = alpha(mixHex(c[0] as string, shade(c[0] as string, 0.3), (row + 5) / 10), 0.92 * a);
          b.ctx.strokeStyle = alpha(c[1] as string, 0.95 * a);
          b.ctx.lineWidth = b.len(0.0022);
          b.ctx.beginPath();
          b.ctx.moveTo(x - r, y - r * 0.6);
          b.ctx.quadraticCurveTo(x - r, y + r * 0.3, x, y + r * 1.1);
          b.ctx.quadraticCurveTo(x + r, y + r * 0.3, x + r, y - r * 0.6);
          b.ctx.closePath();
          b.ctx.fill();
          b.ctx.stroke();
        }
      }
    }
  },
});

export const leafVines = paint({
  id: "leaf-vines", label: "Leaf vines", group: "Nature", defaults: ["#4f9d5b", "#8fd36f"],
  draw(b, c) {
    bothSides(b, (_s, m) => {
      const pts: UV[] = [[0.3, 0.64], [0.21, 0.62], [0.13, 0.55], [0.14, 0.45], [0.2, 0.36], [0.19, 0.26], [0.27, 0.2]];
      strokeCurve(b, pts.map((p) => m(p)), c[0] as string, 0.008, 0.95);
      pts.forEach((p, i) => {
        if (i === 0) return;
        const q = m(p);
        const side = i % 2 ? 1 : -1;
        const [x, y] = b.at(q);
        const L = b.len(0.055 + (i % 3) * 0.01);
        b.ctx.save();
        b.ctx.translate(x, y);
        b.ctx.rotate(side * 0.9 + (m([0, 0])[0] === 0 ? 0 : Math.PI * 0.2));
        b.ctx.fillStyle = alpha(i % 2 ? (c[1] as string) : shade(c[0] as string, 0.15), 0.95);
        b.ctx.beginPath();
        b.ctx.moveTo(0, 0);
        b.ctx.quadraticCurveTo(L * 0.5, -L * 0.45, L, 0);
        b.ctx.quadraticCurveTo(L * 0.5, L * 0.45, 0, 0);
        b.ctx.fill();
        b.ctx.restore();
      });
      disc(b, m([0.27, 0.2]), 0.007, "#ffb3d1", 1);
      disc(b, m([0.14, 0.45]), 0.0055, "#ffe27a", 1);
    });
  },
});

export const petals = paint({
  id: "petals", label: "Petals", group: "Nature", defaults: ["#ffb7cf", "#ff8fb5"],
  draw(b, c) {
    for (let i = 0; i < 34; i++) {
      const k = b.rand();
      const p: UV = k < 0.4 ? [0.5 + (b.rand() - 0.5) * 0.4, 0.74 + b.rand() * 0.1] : [0.3 + (k > 0.7 ? 0.4 : 0) + (b.rand() - 0.5) * 0.2, 0.46 + (b.rand() - 0.5) * 0.14];
      const [x, y] = b.at(p);
      const L = b.len(0.024 + b.rand() * 0.02);
      b.ctx.save();
      b.ctx.translate(x, y);
      b.ctx.rotate(b.rand() * TAU);
      b.ctx.globalAlpha = 0.78 + b.rand() * 0.2;
      b.ctx.fillStyle = b.rand() < 0.5 ? (c[0] as string) : (c[1] as string);
      b.ctx.beginPath();
      b.ctx.moveTo(0, -L);
      b.ctx.quadraticCurveTo(L * 0.9, -L * 0.2, 0, L);
      b.ctx.quadraticCurveTo(-L * 0.9, -L * 0.2, 0, -L);
      b.ctx.fill();
      b.ctx.restore();
    }
    b.ctx.globalAlpha = 1;
  },
});

export const lightningBolt = paint({
  id: "lightning-bolt", label: "Lightning bolt", group: "Costumes", defaults: ["#ffd93d", "#ff5fa8"],
  draw(b, c) {
    const pts: UV[] = [[0.24, 0.9], [0.1, 0.62], [0.19, 0.62], [0.12, 0.32], [0.3, 0.66], [0.2, 0.66]];
    fillPoly(b, pts.map((p) => [p[0] - 0.007, p[1]] as UV), c[1] as string, 0.5);
    fillPoly(b, pts, c[0] as string, 0.96);
    strokeLine(b, [...pts, pts[0] as UV], shade(c[0] as string, -0.25), 0.0025, 0.9);
    sparkleAt(b, [0.3, 0.7], 0.012, "#ffffff", 0.9);
  },
});

export const spiderweb = paint({
  id: "spiderweb", label: "Spider web", group: "Seasons", defaults: ["#3a2f45", "#ffffff"],
  draw(b, c) {
    const o: UV = [0.07, 0.66];
    const rays = 7;
    for (let i = 0; i < rays; i++) {
      const a = -0.5 + (i / (rays - 1)) * 1.6 - 0.9;
      strokeLine(b, [o, [o[0] + Math.cos(a) * 0.4, o[1] - Math.sin(a) * 0.4]], c[0] as string, 0.0035, 0.85);
    }
    for (let r = 1; r <= 5; r++) {
      const pts: UV[] = [];
      for (let i = 0; i < rays; i++) {
        const a = -0.5 + (i / (rays - 1)) * 1.6 - 0.9;
        const rr = r * 0.075;
        pts.push([o[0] + Math.cos(a) * rr, o[1] - Math.sin(a) * rr + (i % 2 ? 0.006 : 0)]);
      }
      strokeCurve(b, pts, c[0] as string, 0.003, 0.8);
    }
    disc(b, [0.27, 0.38], 0.011, c[0] as string, 0.95);
    sparkleAt(b, [0.2, 0.45], 0.008, c[1] as string, 0.7);
  },
});

export const pumpkinCheeks = paint({
  id: "pumpkin-cheeks", label: "Pumpkin cheeks", group: "Seasons", defaults: ["#ff9a3d", "#5fbf5f"],
  draw(b, c) {
    bothSides(b, (_s, m) => {
      const p = m([0.28, 0.45]);
      for (const dx of [-0.032, 0.032]) disc(b, [p[0] + dx, p[1]], 0.043, shade(c[0] as string, -0.1), 1);
      disc(b, p, 0.048, c[0] as string, 1);
      strokeLine(b, [[p[0] - 0.016, p[1] + 0.044], [p[0] - 0.019, p[1] - 0.044]], shade(c[0] as string, -0.3), 0.004, 0.7);
      strokeLine(b, [[p[0] + 0.016, p[1] + 0.044], [p[0] + 0.019, p[1] - 0.044]], shade(c[0] as string, -0.3), 0.004, 0.7);
      fillPoly(b, [[p[0] - 0.006, p[1] + 0.046], [p[0] + 0.006, p[1] + 0.046], [p[0] + 0.011, p[1] + 0.078], [p[0] - 0.004, p[1] + 0.078]], c[1] as string, 1);
      disc(b, [p[0] - 0.02, p[1] - 0.02], 0.011, "#ffffff", 0.6);
    });
  },
});

export const snowflakeCheeks = paint({
  id: "snowflake-cheeks", label: "Snowflake cheeks", group: "Seasons", defaults: ["#9fd8ff", "#ffffff"],
  draw(b, c) {
    bothSides(b, (_s, m) => {
      const p = m([0.28, 0.45]);
      soft(b, p, 0.09, 0.09, c[0] as string, 0.3);
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 + Math.PI / 6;
        const tip: UV = [p[0] + Math.cos(a) * 0.065, p[1] - Math.sin(a) * 0.065];
        strokeLine(b, [p, tip], c[0] as string, 0.007, 0.95);
        const mid: UV = [p[0] + Math.cos(a) * 0.042, p[1] - Math.sin(a) * 0.042];
        for (const s of [-0.7, 0.7]) strokeLine(b, [mid, [mid[0] + Math.cos(a + s) * 0.02, mid[1] - Math.sin(a + s) * 0.02]], c[0] as string, 0.0055, 0.95);
      }
      disc(b, p, 0.01, c[1] as string, 1);
    });
  },
});

export const pandaEyes = paint({
  id: "panda-eyes", label: "Panda eyes", group: "Creatures", defaults: ["#2f2833"],
  draw(b, c) {
    for (const [e, rot] of [[F.eyeR, 0.5], [F.eyeL, -0.5]] as Array<[UV, number]>) {
      soft(b, [e[0] + (e[0] < 0.5 ? -0.01 : 0.01), e[1] - 0.012], 0.105, 0.085, c[0] as string, 0.95, rot);
      soft(b, [e[0], e[1]], 0.085, 0.07, c[0] as string, 0.7, rot);
    }
    soft(b, [0.5, F.noseTip[1] + 0.005], 0.03, 0.022, c[0] as string, 0.95);
  },
});

export const alienGreen = paint({
  id: "alien-green", label: "Alien", group: "Costumes", defaults: ["#7ae582", "#1c1a26"],
  draw(b, c) {
    soft(b, [0.5, 0.5], 0.5, 0.46, c[0] as string, 0.55);
    for (const [e, rot] of [[F.eyeR, 0.42], [F.eyeL, -0.42]] as Array<[UV, number]>) {
      soft(b, e, 0.11, 0.075, c[1] as string, 0.95, rot);
      disc(b, [e[0] + (e[0] < 0.5 ? 0.035 : -0.035), e[1] + 0.02], 0.007, "#ffffff", 0.6);
    }
    for (const dx of [-0.026, 0.026]) strokeLine(b, [[0.5 + dx, F.noseTip[1] - 0.004], [0.5 + dx * 1.2, F.noseTip[1] + 0.012]], c[1] as string, 0.005, 0.7);
  },
});
