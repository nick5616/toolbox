/** Noses, mouths, whiskers, cheek stickers and glasses (SPEC §5.5). */
import { circ, ell, heart, rrect, roundPoly, shade, smooth, star, sticker, sym, at, mixHex, type Pen } from "./helpers";

export const pinkNose = sticker({
  id: "pink-nose", label: "Button nose", group: "Nose and mouth", defaults: ["#ff8fb0"], anchorY: 0.5,
  art(p, c) {
    p.body(roundPoly([[22, 36], [78, 36], [50, 74]], 15), c[0] as string);
    p.shine(38, 44, 9, 4, -12, 0.65);
  },
});

export const clownNose = sticker({
  id: "clown-nose", label: "Clown nose", group: "Nose and mouth", defaults: ["#e53935"], anchorY: 0.5,
  art(p, c) {
    p.body(circ(50, 52, 26), c[0] as string);
    p.shine(40, 41, 9, 5, -35, 0.75);
    p.fill(circ(37, 38, 2.6), "#ffffff", 0.85);
  },
});

export const puppyNose = sticker({
  id: "puppy-nose", label: "Puppy nose", group: "Nose and mouth", defaults: ["#3b2f3d", "#ff9fb7"], anchorY: 0.38,
  art(p, c) {
    p.strokeBody("M50 50 L50 64 M50 64 Q40 78 29 68 M50 64 Q60 78 71 68", shade(c[0] as string, 0.1), 3.4, { outline: false });
    p.body(roundPoly([[20, 26], [80, 26], [50, 56]], 14), c[0] as string);
    p.shine(38, 33, 10, 3.6, -8, 0.75);
    p.fill(ell(37, 31, 3, 1.4), "#ffffff", 0.7);
  },
});

export const bunnyNose = sticker({
  id: "bunny-nose", label: "Bunny nose", group: "Nose and mouth", defaults: ["#ff8fb0", "#ffffff"], anchorY: 0.4,
  art(p, c) {
    p.strokeBody("M50 50 L50 62 M50 62 Q42 70 34 62 M50 62 Q58 70 66 62", "#8b6a7d", 2.6, { outline: false });
    sym(p, () => {
      p.body(rrect(40.5, 64, 9, 17, 3.5), c[1] as string, { outline: "#d9c3d0" });
    });
    p.body(roundPoly([[36, 30], [64, 30], [50, 50]], 8), c[0] as string);
    p.shine(44, 34, 5, 2, -10, 0.7);
  },
});

export const puppyTongue = sticker({
  id: "puppy-tongue", label: "Tongue", group: "Nose and mouth", defaults: ["#ff7fa3"], anchorY: 0.12,
  art(p, c) {
    p.body(smooth([[32, 14], [68, 14], [70, 52], [60, 82], [50, 88], [40, 82], [30, 52]]), c[0] as string);
    p.line("M50 24 L50 56", shade(c[0] as string, -0.3), 2.2, 0.7);
    p.shine(39, 40, 3, 11, 8, 0.5);
  },
});

export const whiskers = sticker({
  id: "whiskers", label: "Whiskers", group: "Nose and mouth", defaults: ["#5b4a63"], anchorY: 0.5, pair: true,
  art(p, c) {
    sym(p, () => {
      p.strokeBody("M32 44 Q16 38 3 38", c[0] as string, 2.1, { outline: false });
      p.strokeBody("M32 50 Q16 50 2 50", c[0] as string, 2.1, { outline: false });
      p.strokeBody("M32 56 Q16 62 3 63", c[0] as string, 2.1, { outline: false });
    });
  },
});

export const kissMark = sticker({
  id: "kiss-mark", label: "Kiss mark", group: "Nose and mouth", defaults: ["#ff4f7a"], anchorY: 0.5,
  art(p, c) {
    p.body("M18 50 C28 34 42 36 50 43 C58 36 72 34 82 50 C70 54 58 54 50 54 C42 54 30 54 18 50Z", c[0] as string);
    p.body("M18 50 C30 56 42 54 50 54 C58 54 70 56 82 50 C76 72 62 76 50 76 C38 76 24 72 18 50Z", shade(c[0] as string, 0.06));
    p.line("M24 50 C38 53 62 53 76 50", shade(c[0] as string, -0.4), 1.4, 0.8);
    p.shine(41, 63, 8, 3, -4, 0.5);
    p.shine(37, 43, 5, 1.8, -16, 0.45);
  },
});

export const blushSticker = sticker({
  id: "blush-sticker", label: "Blush", group: "Cheeks", defaults: ["#ff8fb1", "#ff5f93"], anchorY: 0.5,
  art(p, c) {
    p.body(ell(50, 50, 38, 25), c[0] as string, { outline: false });
    p.fill(ell(50, 50, 30, 18), shade(c[0] as string, 0.25), 0.55);
    for (const x of [36, 50, 64]) p.line(`M${x - 4} 58 L${x + 4} 42`, c[1] as string, 2.6, 0.85);
    p.shine(34, 38, 6, 2.2, -20, 0.5);
  },
});

export const freckleHearts = sticker({
  id: "freckle-hearts", label: "Freckle hearts", group: "Cheeks", defaults: ["#e8738f", "#ff9fb8"], anchorY: 0.5, pair: true,
  art(p, c) {
    const spots: Array<[number, number, number]> = [[22, 48, 4.4], [30, 58, 3.4], [37, 46, 3.2], [14, 60, 3]];
    sym(p, () => {
      spots.forEach(([x, y, s], i) => p.body(heart(x, y, s), i % 2 ? (c[1] as string) : (c[0] as string), { outlineW: 0.8 }));
    });
  },
});

export const pandaPatches = sticker({
  id: "panda-patches", label: "Panda patches", group: "Cheeks", defaults: ["#38303f"], anchorY: 0.5, pair: true,
  art(p, c) {
    sym(p, () => {
      at(p, 27.5, 48, -24, 1, () => {
        p.body(ell(0, 0, 16, 21), c[0] as string, { outline: false });
        p.shine(-6, -9, 4.5, 2.4, -30, 0.35);
      });
    });
  },
});

// ---- glasses (two lenses ≈ 45 units apart, as on a face 100 units wide) ----

function bridge(p: Pen, color: string, y = 49, w = 3.6): void {
  p.strokeBody(`M44 ${y} Q50 ${y - 5} 56 ${y}`, color, w);
}
function arms(p: Pen, color: string, y = 48): void {
  sym(p, () => p.strokeBody(`M9 ${y} L1.5 ${y - 2}`, color, 3.2));
}
function lensShine(p: Pen, x: number, y: number, r: number): void {
  p.line(`M${x - r * 0.55} ${y - r * 0.2} L${x + r * 0.1} ${y - r * 0.75}`, "#ffffff", 2.2, 0.75);
  p.line(`M${x - r * 0.15} ${y + r * 0.1} L${x + r * 0.28} ${y - r * 0.32}`, "#ffffff", 1.4, 0.55);
}

export const sunglassesRound = sticker({
  id: "sunglasses-round", label: "Round shades", group: "Glasses", defaults: ["#3a2f45", "#ff9ccf"], anchorY: 0.5, pair: true,
  art(p, c) {
    arms(p, c[0] as string);
    bridge(p, c[0] as string);
    sym(p, () => {
      p.body(circ(27.5, 50, 18.5), c[0] as string, { raw: lensGrad(p, c[0] as string, c[1] as string, 50, 18.5), outlineW: 2 });
      lensShine(p, 27.5, 50, 18.5);
    });
  },
});

export const sunglassesCat = sticker({
  id: "sunglasses-cat", label: "Cat-eye shades", group: "Glasses", defaults: ["#ff6fa8", "#3a2f45"], anchorY: 0.5, pair: true,
  art(p, c) {
    arms(p, c[0] as string, 44);
    bridge(p, c[0] as string, 47);
    sym(p, () => {
      const d = "M8 38 C14 30 34 32 45 40 C47 52 40 66 27 66 C14 66 8 54 8 38Z";
      p.body(d, c[0] as string, { outlineW: 1.6 });
      p.body("M13 42 C18 37 32 38 40 43 C41 52 36 61 27 61 C18 61 13 52 13 42Z", c[1] as string, { raw: lensGrad(p, c[1] as string, "#7a5aa8", 52, 14), outlineW: 1 });
      lensShine(p, 24, 50, 12);
      p.twinkle(10, 36, 3.5, "#ffffff", 0.9);
    });
  },
});

export const sunglassesShield = sticker({
  id: "sunglasses-shield", label: "Shield shades", group: "Glasses", defaults: ["#35e0d0", "#ff5fd2"], anchorY: 0.5, pair: true,
  art(p, c) {
    p.body("M3 40 C20 34 80 34 97 40 C98 54 90 68 72 66 C60 64 54 56 50 54 C46 56 40 64 28 66 C10 68 2 54 3 40Z", c[0] as string, {
      raw: lensGrad(p, c[0] as string, c[1] as string, 50, 24, true),
      outline: "#2b2440",
      outlineW: 2,
    });
    p.line("M10 42 L36 40 M64 40 L90 42", "#ffffff", 1.4, 0.5);
    lensShine(p, 26, 50, 16);
    lensShine(p, 72, 50, 16);
  },
});

export const sunglassesAviator = sticker({
  id: "sunglasses-aviator", label: "Aviators", group: "Glasses", defaults: ["#e8c26b", "#4a6b83"], anchorY: 0.5, pair: true,
  art(p, c) {
    bridge(p, c[0] as string, 44, 2.6);
    p.strokeBody("M10 40 L2 38", c[0] as string, 2.6);
    p.strokeBody("M90 40 L98 38", c[0] as string, 2.6);
    sym(p, () => {
      p.body("M9 38 C24 34 40 36 46 42 C46 56 40 70 27 70 C14 70 8 52 9 38Z", c[1] as string, {
        raw: lensGrad(p, "#8fb3c9", c[1] as string, 54, 18),
        outline: c[0] as string,
        outlineW: 2.4,
      });
      lensShine(p, 24, 52, 14);
    });
  },
});

export const heartGlasses = sticker({
  id: "heart-glasses", label: "Heart glasses", group: "Glasses", defaults: ["#ff5f9d", "#ffc2dc"], anchorY: 0.5, pair: true,
  art(p, c) {
    arms(p, c[0] as string);
    p.strokeBody("M45 48 Q50 44 55 48", c[0] as string, 3);
    sym(p, () => {
      p.body(heart(27.5, 51, 20), c[0] as string, { outlineW: 1.6 });
      p.fill(heart(27.5, 51, 14.5), c[1] as string, 0.7);
      p.line("M16 44 Q19 40 24 40", "#ffffff", 2.2, 0.85);
    });
  },
});

export const starGlasses = sticker({
  id: "star-glasses", label: "Star glasses", group: "Glasses", defaults: ["#ffc83d", "#fff3b8"], anchorY: 0.5, pair: true,
  art(p, c) {
    arms(p, c[0] as string);
    p.strokeBody("M45 47 Q50 43 55 47", c[0] as string, 3);
    sym(p, () => {
      p.body(star(27.5, 50, 21, 11.5, 5, -90, 4), c[0] as string, { outlineW: 1.6 });
      p.fill(star(27.5, 50.5, 14.5, 8, 5, -90, 3), c[1] as string, 0.75);
      p.line("M21 44 L26 40", "#ffffff", 2, 0.85);
    });
  },
});

export const nerdGlasses = sticker({
  id: "nerd-glasses", label: "Nerd glasses", group: "Glasses", defaults: ["#2f2a3b", "#bfe6ff"], anchorY: 0.5, pair: true,
  art(p, c) {
    p.strokeBody("M45 46 Q50 41 55 46", c[0] as string, 3.4);
    sym(p, () => {
      p.strokeBody("M8 46 L1.5 44", c[0] as string, 3.4);
      p.body(rrect(8, 33, 38, 32, 11), c[0] as string, { outline: false, grad: 0.6 });
      p.fill(rrect(12.5, 37.5, 29, 23, 7.5), c[1] as string, 0.4);
      p.line("M15 55 L24 40", "#ffffff", 2.4, 0.8);
      p.line("M21 57 L26 50", "#ffffff", 1.4, 0.6);
    });
  },
});

/** A lens gradient (top light → bottom colour) — made lazily from the pen's context. */
function lensGrad(p: Pen, top: string, bottom: string, cy: number, r: number, wide = false): CanvasGradient {
  const g = p.ctx.createLinearGradient(wide ? 0 : 0, cy - r, wide ? 100 : 0, cy + r);
  g.addColorStop(0, mixHex(top, "#ffffff", 0.1));
  g.addColorStop(1, bottom);
  return g;
}
