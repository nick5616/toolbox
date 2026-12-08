/** Wings and little things: snowflake, pumpkin, ghost, bat, fruit, flowers, butterfly (SPEC §5.5). */
import { alpha, at, circ, ell, leaf, roundPoly, shade, sticker, sym } from "./helpers";

// ---- wings (placed around the shoulders or head; each is a left wing mirrored) ----

export const wingsFairy = sticker({
  id: "wings-fairy", label: "Fairy wings", group: "Wings", defaults: ["#b8e6ff", "#ffc4ee"], anchorY: 0.5,
  art(p, c) {
    sym(p, () => {
      const up = "M42 54 C38 26 18 4 6 8 C-2 20 8 44 42 56Z";
      const lo = "M42 58 C26 58 8 66 8 82 C20 90 38 78 42 60Z";
      for (const d of [up, lo]) {
        const g = p.ctx.createLinearGradient(0, 0, 44, 90);
        g.addColorStop(0, alpha(c[0] as string, 0.92));
        g.addColorStop(1, alpha(c[1] as string, 0.82));
        p.body(d, c[0] as string, { raw: g, outline: "#ffffff", outlineW: 1.6 });
      }
      p.line("M42 54 C30 38 20 24 10 12", "#ffffff", 1.1, 0.7);
      p.line("M42 55 C28 46 16 38 7 30", "#ffffff", 1, 0.55);
      p.line("M42 60 C28 66 18 72 12 80", "#ffffff", 1, 0.6);
      p.shine(20, 24, 3, 9, -40, 0.4);
      p.twinkle(18, 76, 3, "#ffffff", 0.9);
    });
  },
});

export const wingsAngel = sticker({
  id: "wings-angel", label: "Angel wings", group: "Wings", defaults: ["#ffffff", "#cfe0ff"], anchorY: 0.5,
  art(p, c) {
    sym(p, () => {
      // three rows of feathers fanning out from the shoulder
      const rows: Array<[number, number, number]> = [[3, 38, 9], [4, 31, 8], [5, 24, 7]];
      rows.forEach(([n, len, w], r) => {
        for (let i = 0; i < n + 3; i++) {
          const a = -108 + i * (84 / (n + 2)) + r * 9;
          at(p, 44, 56 + r * -6, a, 1, () => p.body(leaf(0, 0, 0, -len - r * -4, w), r === 2 ? (c[0] as string) : shade(c[0] as string, -0.02 * (2 - r)), { outline: c[1] as string, outlineW: 1 }));
        }
      });
      p.shine(24, 36, 3, 8, -30, 0.5);
    });
  },
});

export const wingsBat = sticker({
  id: "wings-bat", label: "Bat wings", group: "Wings", defaults: ["#4a3a5c", "#7a5c96"], anchorY: 0.5,
  art(p, c) {
    sym(p, () => {
      p.body("M44 54 C34 22 14 8 2 18 C10 22 12 30 12 38 C18 32 24 34 26 42 C30 36 36 38 38 48 C40 44 43 46 44 54Z", c[0] as string);
      p.line("M44 54 C32 40 18 28 4 20", c[1] as string, 1.6, 0.9);
      p.line("M44 54 C34 46 24 42 14 40", c[1] as string, 1.3, 0.7);
      p.line("M44 54 C38 50 32 46 28 42", c[1] as string, 1.1, 0.6);
      p.shine(22, 24, 3, 6, -40, 0.25);
    });
  },
});

// ---- things ----

export const snowflake = sticker({
  id: "snowflake", label: "Snowflake", group: "Things", defaults: ["#a8dcff", "#ffffff"],
  art(p, c) {
    for (let i = 0; i < 6; i++) {
      at(p, 50, 50, i * 60, 1, () => {
        p.strokeBody("M0 0 L0 -40", c[0] as string, 4.6);
        p.strokeBody("M0 -24 L-9 -33 M0 -24 L9 -33", c[0] as string, 3.4);
        p.strokeBody("M0 -12 L-6 -18 M0 -12 L6 -18", c[0] as string, 3);
      });
    }
    p.body(circ(50, 50, 6), c[1] as string, { outline: c[0] as string });
  },
});

export const pumpkin = sticker({
  id: "pumpkin", label: "Pumpkin", group: "Things", defaults: ["#ff9a3d", "#6fbf5f"],
  art(p, c) {
    p.body(ell(30, 58, 22, 29), shade(c[0] as string, -0.1));
    p.body(ell(70, 58, 22, 29), shade(c[0] as string, -0.1));
    p.body(ell(50, 58, 24, 31), c[0] as string);
    p.line("M42 32 Q36 58 42 86 M58 32 Q64 58 58 86", shade(c[0] as string, -0.3), 1.3, 0.55);
    p.body("M46 30 Q46 18 52 12 L58 14 Q54 20 54 30Z", c[1] as string);
    p.body("M54 16 Q66 10 70 20 Q62 18 58 22", c[1] as string, { grad: 0 });
    p.fill("M33 52 L43 52 L38 43Z M57 52 L67 52 L62 43Z", "#5a2d12", 1);
    p.fill("M36 66 Q50 82 64 66 Q50 72 36 66Z", "#5a2d12", 1);
    p.shine(34, 44, 6, 3, -40, 0.4);
  },
});

export const ghost = sticker({
  id: "ghost", label: "Ghost", group: "Things", defaults: ["#ffffff", "#ff9fc4"],
  art(p, c) {
    p.body("M18 88 L18 46 C18 18 82 18 82 46 L82 88 L72 80 L61 90 L50 80 L39 90 L28 80Z", c[0] as string, { outline: "#cfc8e6" });
    p.body(ell(16, 60, 7, 5, 30), c[0] as string, { outline: "#cfc8e6", grad: 0.3 });
    p.body(ell(84, 60, 7, 5, -30), c[0] as string, { outline: "#cfc8e6", grad: 0.3 });
    p.eyes(50, 46, 24, 3.6);
    p.blush(50, 54, 38, 4.4, c[1] as string, 0.6);
    p.fill(ell(50, 58, 3.2, 4.2), "#4a3a58", 1);
    p.shine(34, 32, 6, 3, -35, 0.7);
  },
});

export const batSticker = sticker({
  id: "bat", label: "Bat", group: "Things", defaults: ["#4a3a5c", "#ff9fc4"],
  art(p, c) {
    sym(p, () => {
      p.body("M46 50 C36 30 18 24 4 34 C14 36 16 44 16 52 C22 46 30 48 34 56 C38 50 44 54 46 62Z", c[0] as string);
      p.body(roundPoly([[34, 34], [30, 12], [46, 28]], 3), c[0] as string);
    });
    p.body(ell(50, 54, 15, 17), c[0] as string);
    p.fill(ell(50, 58, 9, 10), shade(c[0] as string, 0.18), 0.8);
    p.eyes(50, 50, 13, 3, "#ffffff");
    p.dot(43.5, 50, 1.4, "#2a2030");
    p.dot(56.5, 50, 1.4, "#2a2030");
    p.fill("M47 60 L47.5 64 L50 61Z M53 60 L52.5 64 L50 61Z", "#ffffff", 1);
    p.blush(50, 57, 27, 2.4, c[1] as string, 0.6);
  },
});

export const cherries = sticker({
  id: "cherries", label: "Cherries", group: "Things", defaults: ["#ff4f6d", "#6fbf5f"],
  art(p, c) {
    p.strokeBody("M30 64 Q34 30 58 12 M70 70 Q66 34 58 12", "#7a9a4a", 3.2);
    p.body(leaf(58, 14, 90, 22, 8), c[1] as string);
    p.body(circ(30, 72, 17), c[0] as string);
    p.body(circ(70, 76, 17), shade(c[0] as string, -0.05));
    p.shine(24, 66, 5, 2.6, -40, 0.7);
    p.shine(64, 70, 5, 2.6, -40, 0.7);
  },
});

export const strawberry = sticker({
  id: "strawberry", label: "Strawberry", group: "Things", defaults: ["#ff4f66", "#6fbf5f"],
  art(p, c) {
    p.body("M50 92 C20 78 10 50 16 34 C22 22 40 24 50 28 C60 24 78 22 84 34 C90 50 80 78 50 92Z", c[0] as string);
    p.detail((x) => {
      x.fillStyle = "#ffe9a8";
      for (const [dx, dy] of [[34, 44], [50, 40], [66, 44], [28, 58], [42, 54], [58, 54], [72, 58], [36, 70], [50, 68], [64, 70], [50, 82]] as const) {
        x.beginPath();
        x.ellipse(dx, dy, 1.6, 2.4, 0, 0, Math.PI * 2);
        x.fill();
      }
    });
    for (const a of [-60, -30, 0, 30, 60]) at(p, 50, 28, a, 1, () => p.body(leaf(0, 2, 0, -17, 5.4), c[1] as string, { outlineW: 1 }));
    p.shine(30, 40, 4, 8, 20, 0.4);
  },
});

export const mushroom = sticker({
  id: "mushroom", label: "Mushroom", group: "Things", defaults: ["#ff5f6d", "#fff3e0"],
  art(p, c) {
    p.body("M36 56 L36 82 Q50 92 64 82 L64 56Z", c[1] as string, { outline: "#dcc6a8" });
    p.body("M8 58 C8 20 92 20 92 58 C92 64 84 66 50 66 C16 66 8 64 8 58Z", c[0] as string);
    for (const [x, y, r] of [[28, 44, 6.5], [52, 32, 7.5], [72, 46, 6], [46, 54, 3.8]] as const) p.dot(x, y, r, "#ffffff", 0.95);
    p.eyes(50, 74, 14, 2.4);
    p.blush(50, 79, 24, 2.8, "#ff9fb0", 0.6);
    p.smile(50, 79, 6, "#3a2438", 1.1);
  },
});

export const daisy = sticker({
  id: "daisy", label: "Daisy", group: "Things", defaults: ["#ffffff", "#ffd54a"],
  art(p, c) {
    for (let i = 0; i < 12; i++) at(p, 50, 50, i * 30, 1, () => p.body(ell(0, -29, 8, 18), c[0] as string, { outline: "#cfd8e8", outlineW: 1 }));
    p.body(circ(50, 50, 14), c[1] as string);
    p.shine(46, 45, 4, 2.4, -35, 0.6);
  },
});

export const sakura = sticker({
  id: "sakura", label: "Sakura", group: "Things", defaults: ["#ffc2d6", "#ff8fb0"],
  art(p, c) {
    for (let i = 0; i < 5; i++) {
      at(p, 50, 50, i * 72, 1, () => {
        p.body("M0 -4 C-14 -16 -20 -34 -12 -42 C-8 -39 -3 -42 0 -36 C3 -42 8 -39 12 -42 C20 -34 14 -16 0 -4Z", c[0] as string, { outlineW: 1 });
        p.line("M0 -8 L0 -26", shade(c[1] as string, 0.1), 1, 0.7);
      });
    }
    p.dot(50, 50, 4.2, c[1] as string);
    for (let i = 0; i < 5; i++) at(p, 50, 50, i * 72 + 36, 1, () => p.dot(0, -11, 1.3, "#ffd75e"));
  },
});

export const butterfly = sticker({
  id: "butterfly", label: "Butterfly", group: "Things", defaults: ["#ff9ed8", "#9ad7ff", "#ffd75e"], anchorY: 0.5,
  art(p, c) {
    sym(p, () => {
      p.body("M48 46 C42 10 4 6 6 36 C7 52 28 56 47 52Z", c[0] as string);
      p.body("M48 54 C44 80 22 94 14 76 C10 64 28 56 47 56Z", c[1] as string);
      p.fill(circ(24, 30, 7), "#ffffff", 0.55);
      p.fill(circ(26, 72, 5), c[2] as string, 0.8);
      p.fill(circ(15, 40, 3), c[2] as string, 0.8);
    });
    p.body(ell(50, 52, 3.6, 17), "#5b4a73");
    p.line("M49 36 Q42 22 36 18 M51 36 Q58 22 64 18", "#5b4a73", 1.4);
    p.dot(36, 18, 1.8, "#5b4a73");
    p.dot(64, 18, 1.8, "#5b4a73");
  },
});
