/** Freckles, gems, glitter and other small bright things on the face (SPEC §5.5), in canonical UV. */
import {
  F, bothSides, disc, gem, heartAt, inEllipse, paint, shade, soft, sparkleAt, starAt, strokeLine,
  type Brush, type UV,
} from "./uvkit";

/** Where freckles live: across the nose and over both cheekbones. */
function freckleSpots(b: Brush, n: number): UV[] {
  const out: UV[] = [];
  for (let i = 0; i < n; i++) {
    const k = b.rand();
    if (k < 0.3) out.push(inEllipse(b, [0.5, 0.52], 0.07, 0.085));
    else if (k < 0.65) out.push(inEllipse(b, [0.31, 0.5], 0.14, 0.055));
    else out.push(inEllipse(b, [0.69, 0.5], 0.14, 0.055));
  }
  return out;
}

export const freckles = paint({
  id: "freckles", label: "Freckles", group: "Freckles", defaults: ["#8d5524"],
  draw(b, c) {
    for (const p of freckleSpots(b, 140)) disc(b, p, 0.003 + b.rand() * 0.004, c[0] as string, 0.35 + b.rand() * 0.4);
  },
});

export const frecklesStar = paint({
  id: "freckles-star", label: "Star freckles", group: "Freckles", defaults: ["#c97a52", "#ffe2b8"],
  draw(b, c) {
    for (const p of freckleSpots(b, 34)) starAt(b, p, 0.011 + b.rand() * 0.008, c[0] as string, 0.55 + b.rand() * 0.35, 5, -Math.PI / 2 + b.rand());
    for (const p of freckleSpots(b, 8)) sparkleAt(b, p, 0.01, c[1] as string, 0.7);
  },
});

export const frecklesHeart = paint({
  id: "freckles-heart", label: "Heart freckles", group: "Freckles", defaults: ["#e8738f", "#ff9fb8"],
  draw(b, c) {
    freckleSpots(b, 26).forEach((p, i) => heartAt(b, p, 0.01 + b.rand() * 0.007, i % 3 ? (c[0] as string) : (c[1] as string), 0.7 + b.rand() * 0.25));
  },
});

export const frecklesGold = paint({
  id: "freckles-gold", label: "Gold freckles", group: "Freckles", defaults: ["#e0a83a", "#fff3b0"],
  draw(b, c) {
    for (const p of freckleSpots(b, 90)) {
      const r = 0.0028 + b.rand() * 0.004;
      disc(b, p, r * 1.5, c[0] as string, 0.22);
      disc(b, p, r, c[0] as string, 0.75);
      disc(b, [p[0] - r * 0.3, p[1] + r * 0.3], r * 0.4, c[1] as string, 0.9);
    }
  },
});

export const noseStars = paint({
  id: "nose-stars", label: "Nose stars", group: "Freckles", defaults: ["#ffd75e", "#ffffff"],
  draw(b, c) {
    const pts: Array<[UV, number]> = [[[0.5, 0.57], 0.026], [[0.45, 0.5], 0.02], [[0.55, 0.51], 0.022], [[0.5, 0.44], 0.018], [[0.39, 0.49], 0.016], [[0.61, 0.5], 0.016], [[0.33, 0.46], 0.014], [[0.67, 0.46], 0.014]];
    for (const [p, r] of pts) {
      starAt(b, p, r, c[0] as string, 0.95, 5, -Math.PI / 2, 0.42);
      disc(b, [p[0] - r * 0.18, p[1] + r * 0.2], r * 0.18, c[1] as string, 0.9);
    }
  },
});

export const cheekHeart = paint({
  id: "cheek-heart", label: "Cheek hearts", group: "Hearts", defaults: ["#ff5f93", "#ffc2d9"],
  draw(b, c) {
    bothSides(b, (side, m) => {
      const p = m([0.285, 0.45]);
      soft(b, p, 0.1, 0.1, c[1] as string, 0.55);
      heartAt(b, p, 0.056, shade(c[0] as string, -0.15), 1);
      heartAt(b, [p[0], p[1] + 0.002], 0.05, c[0] as string, 1);
      disc(b, [p[0] - 0.02 * side, p[1] + 0.02], 0.01, "#ffffff", 0.8);
    });
  },
});

export const underEyeHearts = paint({
  id: "under-eye-hearts", label: "Under-eye hearts", group: "Hearts", defaults: ["#ff6f9f", "#ffd1e1"],
  draw(b, c) {
    bothSides(b, (_s, m) => {
      const e = m(F.eyeR);
      for (let i = 0; i < 5; i++) {
        const t = i / 4;
        const p: UV = [e[0] - 0.07 + t * 0.14 * (e[0] < 0.5 ? 1 : -1), e[1] - 0.075 - Math.sin(t * Math.PI) * -0.012];
        heartAt(b, p, 0.015 + (i === 2 ? 0.006 : 0), i % 2 ? (c[1] as string) : (c[0] as string), 0.95);
      }
    });
  },
});

export const glitterTears = paint({
  id: "glitter-tears", label: "Glitter tears", group: "Glitter", defaults: ["#bfe9ff", "#ff9fe0"],
  draw(b, c) {
    bothSides(b, (_s, m) => {
      const e = m(F.eyeOuterR);
      for (let i = 0; i < 150; i++) {
        const t = b.rand();
        const p: UV = [e[0] + (e[0] < 0.5 ? 1 : -1) * (0.02 + t * 0.03) + (b.rand() - 0.5) * 0.1 * (1 - t * 0.4), e[1] - 0.05 - t * 0.2];
        disc(b, p, 0.0026 + b.rand() * 0.0044, b.rand() < 0.5 ? (c[0] as string) : (c[1] as string), 0.5 + b.rand() * 0.45);
      }
      for (let i = 0; i < 3; i++) gem(b, [e[0] + (e[0] < 0.5 ? 0.025 : -0.025) * (i + 1), e[1] - 0.09 - i * 0.055], 0.018 - i * 0.003, i % 2 ? (c[1] as string) : (c[0] as string));
    });
  },
});

export const rhinestones = paint({
  id: "rhinestones", label: "Rhinestones", group: "Glitter", defaults: ["#9fdcff", "#ffb3e6"],
  draw(b, c) {
    bothSides(b, (_s, m) => {
      const o = m(F.eyeOuterR);
      const arc: UV[] = [];
      for (let i = 0; i < 7; i++) {
        const t = i / 6;
        const a = Math.PI * (0.95 + t * 0.9);
        arc.push([o[0] - Math.cos(a) * 0.1 * (o[0] < 0.5 ? 1 : -1) - 0.03 * (o[0] < 0.5 ? 1 : -1), o[1] - Math.sin(a) * 0.085 + 0.02]);
      }
      arc.forEach((p, i) => gem(b, p, i === 3 ? 0.02 : 0.0135 - Math.abs(i - 3) * 0.0012, i % 2 ? (c[1] as string) : (c[0] as string)));
    });
  },
});

export const sequins = paint({
  id: "sequins", label: "Sequins", group: "Glitter", defaults: ["#ff9fd8", "#9fe3ff"],
  draw(b, c) {
    for (const side of [0.3, 0.7]) {
      for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 7; col++) {
          const p: UV = [side + (col - 3) * 0.04 + (row % 2) * 0.02, 0.45 + (row - 3) * 0.035];
          const d = Math.hypot((p[0] - side) / 0.13, (p[1] - 0.45) / 0.115);
          if (d > 1) continue;
          const col1 = (row + col) % 2 ? (c[0] as string) : (c[1] as string);
          disc(b, p, 0.021, shade(col1, -0.3), 0.9 * (1 - d * 0.35));
          disc(b, p, 0.0185, col1, 0.95 * (1 - d * 0.35));
          disc(b, [p[0] - 0.004, p[1] + 0.004], 0.0065, "#ffffff", 0.8 * (1 - d * 0.35));
        }
      }
    }
  },
});

export const pearlDots = paint({
  id: "pearl-dots", label: "Pearls", group: "Glitter", defaults: ["#fff6ef"],
  draw(b, c) {
    const pearl = (p: UV, r0: number) => {
      const r = r0 * 1.6;
      disc(b, [p[0] + r * 0.18, p[1] - r * 0.22], r * 1.1, "#c7a9b8", 0.4);
      disc(b, p, r, c[0] as string, 1);
      disc(b, [p[0] - r * 0.3, p[1] + r * 0.3], r * 0.4, "#ffffff", 0.95);
    };
    bothSides(b, (_s, m) => {
      const e = m(F.eyeR);
      for (let i = 0; i < 6; i++) pearl([e[0] - 0.09 + i * 0.034 * (e[0] < 0.5 ? 1 : -1) * 0 + (e[0] < 0.5 ? i * 0.034 : -i * 0.034), e[1] - 0.085 - Math.sin((i / 5) * Math.PI) * -0.012], 0.0085);
      for (let i = 0; i < 4; i++) pearl([m([0.3, 0.75])[0] + (e[0] < 0.5 ? i * 0.03 : -i * 0.03) - 0.03 * (e[0] < 0.5 ? 1 : -1), 0.78 - i * 0.008], 0.007);
    });
  },
});

export const holoHighlight = paint({
  id: "holo-highlight", label: "Holo highlighter", group: "Glitter", defaults: ["#ffd1f0", "#bff4ff", "#e3d1ff"],
  draw(b, c) {
    const spots: Array<[UV, number, number]> = [[[0.5, 0.64], 0.05, 0.14], [[0.3, 0.52], 0.14, 0.065], [[0.7, 0.52], 0.14, 0.065], [[0.5, 0.45], 0.06, 0.035], [[0.5, 0.2], 0.07, 0.04], [[0.34, 0.77], 0.12, 0.035], [[0.66, 0.77], 0.12, 0.035]];
    spots.forEach(([p, rx, ry], i) => {
      soft(b, p, rx, ry, c[i % 3] as string, 0.85, i === 1 ? -0.4 : i === 2 ? 0.4 : 0);
      soft(b, [p[0] + 0.01, p[1] - 0.005], rx * 0.6, ry * 0.6, c[(i + 1) % 3] as string, 0.7, i === 1 ? -0.4 : i === 2 ? 0.4 : 0);
      soft(b, p, rx * 0.35, ry * 0.35, "#ffffff", 0.85);
    });
  },
});

export const constellation = paint({
  id: "constellation", label: "Constellation", group: "Sky", defaults: ["#ffe9a8", "#ffffff"],
  draw(b, c) {
    const lineSets: UV[][] = [
      [[0.2, 0.55], [0.26, 0.5], [0.32, 0.46], [0.36, 0.38], [0.3, 0.34]],
      [[0.8, 0.52], [0.74, 0.47], [0.69, 0.43], [0.62, 0.4]],
      [[0.4, 0.84], [0.47, 0.8], [0.55, 0.84], [0.62, 0.78]],
    ];
    for (const pts of lineSets) {
      strokeLine(b, pts, c[1] as string, 0.0016, 0.65);
      pts.forEach((p, i) => {
        disc(b, p, 0.007, c[0] as string, 0.2);
        i % 2 ? disc(b, p, 0.0045, c[1] as string, 1) : sparkleAt(b, p, 0.012, c[0] as string, 1);
      });
    }
  },
});

export const moonBrow = paint({
  id: "moon-brow", label: "Moon brow", group: "Sky", defaults: ["#ffd75e", "#fff4c2"],
  draw(b, c) {
    const [x, y] = b.at([0.69, 0.81]);
    const R = b.len(0.05);
    const ctx = b.ctx;
    ctx.fillStyle = c[0] as string;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.arc(x + R * 0.42, y - R * 0.12, R * 0.82, 0, Math.PI * 2, true);
    ctx.fill("evenodd");
    disc(b, [0.63, 0.83], 0.005, c[1] as string, 0.95);
    sparkleAt(b, [0.78, 0.8], 0.013, c[1] as string, 0.95);
    sparkleAt(b, [0.57, 0.77], 0.009, c[0] as string, 0.9);
    disc(b, [0.74, 0.74], 0.004, c[0] as string, 0.9);
  },
});

export const pierrotTear = paint({
  id: "pierrot-tear", label: "Pierrot tear", group: "Sky", defaults: ["#4a7bd8", "#ffffff"],
  draw(b, c) {
    const e = F.eyeR;
    const x = e[0] + 0.005, y = e[1] - 0.09;
    const [px0, py0] = b.at([x, y]);
    const ctx = b.ctx;
    const s = b.len(0.04);
    ctx.fillStyle = c[0] as string;
    ctx.beginPath();
    ctx.moveTo(px0, py0 - s * 1.5);
    ctx.bezierCurveTo(px0 + s * 0.2, py0 - s * 0.7, px0 + s * 1.1, py0 + s * 0.2, px0, py0 + s * 0.95);
    ctx.bezierCurveTo(px0 - s * 1.1, py0 + s * 0.2, px0 - s * 0.2, py0 - s * 0.7, px0, py0 - s * 1.5);
    ctx.fill();
    disc(b, [x - 0.006, y - 0.004], 0.01, c[1] as string, 0.85);
    starAt(b, [e[0] - 0.06, e[1] - 0.15], 0.022, c[0] as string, 0.95);
  },
});

export const butterflyMask = paint({
  id: "butterfly-mask", label: "Butterfly mask", group: "Masks", defaults: ["#b48cff", "#ff9fd8"],
  draw(b, c) {
    const ctx = b.ctx;
    bothSides(b, (_s, m) => {
      const wing = (pts: UV[], c1: string, c2: string, a: number) => {
        const P = pts.map((p) => b.at(m(p)));
        const g = ctx.createLinearGradient(b.at(m([0.45, 0.6]))[0], 0, b.at(m([0.08, 0.6]))[0], 0);
        g.addColorStop(0, c1);
        g.addColorStop(1, c2);
        ctx.globalAlpha = a;
        ctx.fillStyle = g;
        ctx.beginPath();
        const n = P.length;
        const mid = (i: number): [number, number] => {
          const p = P[i % n] as [number, number], q = P[(i + 1) % n] as [number, number];
          return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        };
        const m0 = mid(n - 1);
        ctx.moveTo(m0[0], m0[1]);
        for (let i = 0; i < n; i++) {
          const p = P[i] as [number, number];
          const q = mid(i);
          ctx.quadraticCurveTo(p[0], p[1], q[0], q[1]);
        }
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
      };
      // upper wing sweeps up over the brow to the temple, lower wing down over the cheekbone
      wing([[0.46, 0.66], [0.4, 0.9], [0.24, 0.97], [0.08, 0.86], [0.07, 0.7], [0.22, 0.62]], c[0] as string, c[1] as string, 0.85);
      wing([[0.45, 0.56], [0.36, 0.5], [0.24, 0.42], [0.1, 0.44], [0.12, 0.56], [0.28, 0.6]], c[1] as string, c[0] as string, 0.85);
      for (const [p, r] of [[[0.24, 0.8], 0.025], [[0.32, 0.88], 0.016], [[0.15, 0.74], 0.014], [[0.2, 0.5], 0.015]] as Array<[UV, number]>) disc(b, m(p), r, "#ffffff", 0.7);
      strokeLine(b, [m([0.44, 0.64]), m([0.3, 0.8]), m([0.14, 0.78])], "#ffffff", 0.003, 0.6);
      sparkleAt(b, m([0.1, 0.92]), 0.02, "#ffffff", 0.9);
    });
  },
});
