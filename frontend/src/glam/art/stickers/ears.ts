/** Ears, hats and little animals that sit on the head (SPEC §5.5). All drawn by code in a 100-unit box. */
import { circ, ell, leaf, poly, roundPoly, shade, smooth, sticker, sym, type Pen } from "./helpers";

/** A slim headband the ears sit on. */
function band(p: Pen, color: string): void {
  p.strokeBody("M10 88 Q50 101 90 88", shade(color, -0.1), 4.2);
}

export const catEars = sticker({
  id: "cat-ears", label: "Cat ears", group: "Ears", defaults: ["#f4b3cd", "#ff8fb5"], anchorY: 0.9,
  art(p, c) {
    band(p, c[0] as string);
    sym(p, () => {
      p.body(roundPoly([[9, 88], [13, 30], [47, 80]], 9), c[0] as string);
      p.fill(roundPoly([[17, 78], [19, 44], [38, 74]], 6), c[1] as string, 0.95);
      p.shine(22, 48, 2.2, 6, 20, 0.5);
    });
  },
});

export const bunnyEars = sticker({
  id: "bunny-ears", label: "Bunny ears", group: "Ears", defaults: ["#fff6fb", "#ffc1d8"], anchorY: 0.9,
  art(p, c) {
    band(p, "#ffd1e3");
    sym(p, () => {
      p.body(smooth([[27, 90], [14, 66], [14, 34], [26, 10], [38, 30], [42, 64], [40, 88]]), c[0] as string);
      p.fill(smooth([[28, 84], [22, 62], [23, 36], [27, 22], [32, 38], [34, 64], [34, 82]]), c[1] as string, 0.95);
      p.shine(20, 40, 2, 9, 8, 0.6);
    });
  },
});

export const bearEars = sticker({
  id: "bear-ears", label: "Bear ears", group: "Ears", defaults: ["#c98e5c", "#f2c9a0"], anchorY: 0.9,
  art(p, c) {
    band(p, c[0] as string);
    sym(p, () => {
      p.body(circ(21, 70, 16), c[0] as string);
      p.fill(circ(21, 71, 8.5), c[1] as string);
      p.shine(15, 62, 3.5, 2, -30, 0.5);
    });
  },
});

export const puppyEars = sticker({
  // A pair drawn at the square's far edges: placed once on the "ears" anchor at ≈ 1.5 face widths, the ears hang
  // beside the face (QA: ears drawn inside the square sat on the cheeks).
  id: "puppy-ears", label: "Puppy ears", group: "Ears", defaults: ["#b98253", "#8a5a37"], anchorY: 0.4, pair: true,
  art(p, c) {
    sym(p, () => {
      p.body(smooth([[14.4, 18], [5.7, 26], [2, 52], [3.2, 80], [9.4, 92], [16.9, 80], [20.6, 50], [20.6, 24]]), c[0] as string);
      p.fill(smooth([[13.2, 28], [7.6, 36], [5.7, 56], [7.6, 78], [11.9, 80], [14.4, 56]]), c[1] as string, 0.55);
      p.shine(14.4, 28, 2.4, 6, 10, 0.4);
    });
  },
});

export const foxEars = sticker({
  id: "fox-ears", label: "Fox ears", group: "Ears", defaults: ["#f59a4a", "#fff3e6", "#5a3322"], anchorY: 0.9,
  art(p, c) {
    band(p, c[0] as string);
    sym(p, () => {
      p.body(roundPoly([[8, 88], [11, 18], [48, 80]], 6), c[0] as string);
      p.fill(roundPoly([[11, 18], [9.5, 40], [26, 28]], 3), c[2] as string, 0.95);
      p.fill(roundPoly([[17, 78], [18, 42], [37, 74]], 5), c[1] as string, 0.95);
      p.shine(20, 40, 2, 5, 14, 0.4);
    });
  },
});

export const deerEars = sticker({
  id: "deer-ears", label: "Deer ears", group: "Ears", defaults: ["#d7a873", "#ffd9c4", "#fff7ee"], anchorY: 0.9,
  art(p, c) {
    band(p, c[0] as string);
    sym(p, () => {
      p.ctx.save();
      p.ctx.translate(26, 62);
      p.ctx.rotate(-0.5);
      p.body(leaf(0, 26, 0, -34, 15), c[0] as string);
      p.fill(leaf(0, 20, 0, -26, 8.5), c[1] as string, 0.95);
      p.dot(-2, -8, 1.5, c[2] as string, 0.9);
      p.dot(3, 4, 1.3, c[2] as string, 0.9);
      p.ctx.restore();
    });
  },
});

export const frogHat = sticker({
  id: "frog-hat", label: "Frog hat", group: "Ears", defaults: ["#7fd88f", "#ffffff", "#ff9ab6"], anchorY: 0.9,
  art(p, c) {
    p.body("M6 92 C6 58 26 50 50 50 C74 50 94 58 94 92Z", c[0] as string);
    sym(p, () => {
      p.body(circ(28, 44, 17), c[0] as string);
      p.fill(circ(28, 44, 12.5), c[1] as string);
      p.dot(29.5, 45, 7, "#2f3d3a");
      p.dot(27, 41.5, 2.6, "#ffffff");
      p.fill(ell(24, 74, 6.5, 4, 0), c[2] as string, 0.5);
    });
    p.smile(50, 78, 18, "#2f6b45", 1.6);
    p.shine(40, 62, 10, 3, -8, 0.4);
  },
});

export const chick = sticker({
  id: "chick", label: "Chick", group: "Ears", defaults: ["#ffe27a", "#ff9d3d", "#ff8fb0"], anchorY: 0.92,
  art(p, c) {
    p.body(smooth([[36, 38], [40, 24], [44, 34], [50, 18], [56, 34], [60, 24], [64, 38]], false), c[0] as string, { grad: 0 });
    p.body(ell(50, 64, 33, 28), c[0] as string);
    p.body(smooth([[16, 66], [8, 58], [12, 76], [24, 80]]), shade(c[0] as string, -0.08));
    p.body(smooth([[84, 66], [92, 58], [88, 76], [76, 80]]), shade(c[0] as string, -0.08));
    p.body(poly([[43, 61], [57, 61], [50, 71]]), c[1] as string, { outlineW: 1 });
    p.eyes(50, 56, 30, 3.3);
    p.blush(50, 64, 50, 4, c[2] as string, 0.6);
    p.body(poly([[36, 90], [32, 98], [38, 94], [42, 99], [44, 90]]), c[1] as string, { grad: 0 });
    p.body(poly([[56, 90], [58, 99], [62, 94], [68, 98], [64, 90]]), c[1] as string, { grad: 0 });
    p.shine(34, 48, 6, 3, -35, 0.55);
  },
});

export const pandaEars = sticker({
  id: "panda-ears", label: "Panda ears", group: "Ears", defaults: ["#3a3340", "#ffffff"], anchorY: 0.9,
  art(p, c) {
    p.strokeBody("M12 88 Q50 101 88 88", "#f4f1f6", 4);
    sym(p, () => {
      p.body(circ(22, 72, 15.5), c[0] as string);
      p.fill(circ(22, 73, 7.5), shade(c[0] as string, 0.18), 0.9);
      p.shine(16.5, 64, 3.6, 2, -30, 0.45);
    });
  },
});
