/** Bows, crowns, horns, hats and hair clips (SPEC §5.5). */
import { at, circ, ell, heart, leaf, roundPoly, rrect, shade, sparkle4, star, sticker, sym, trace, type Pen } from "./helpers";

export const bow = sticker({
  id: "bow", label: "Bow", group: "Head wear", defaults: ["#ff7fb0", "#ffc2d9"], anchorY: 0.5,
  art(p, c) {
    drawBow(p, c[0] as string, c[1] as string, 1);
  },
});

function drawBow(p: Pen, main: string, light: string, k: number): void {
  at(p, 50, 50, 0, k, () => {
    p.ctx.translate(-50, -50);
    // tails
    p.body("M47 56 L30 90 L42 85 L48 96 L53 62Z", shade(main, -0.08));
    p.body("M53 56 L70 90 L58 85 L52 96 L47 62Z", shade(main, -0.08));
    sym(p, () => {
      p.body("M48 50 C34 18 6 20 7 50 C6 80 34 82 48 50Z", main);
      p.fill("M44 50 C34 32 16 33 15 50 C16 66 34 68 44 50Z", light, 0.45);
      p.line("M44 38 C32 28 18 30 14 42", "#ffffff", 1.6, 0.45);
    });
    p.body(ell(50, 52, 8.5, 10.5), shade(main, 0.06));
    p.shine(47, 47, 3, 4, -20, 0.55);
  });
}

export const bigBow = sticker({
  id: "big-bow", label: "Big bow", group: "Head wear", defaults: ["#ff5f9d", "#ffffff"], anchorY: 0.5,
  art(p, c) {
    p.body("M46 58 L22 92 L38 88 L44 99 L52 66Z", shade(c[0] as string, -0.1));
    p.body("M54 58 L78 92 L62 88 L56 99 L48 66Z", shade(c[0] as string, -0.1));
    sym(p, () => {
      p.body("M47 50 C34 8 2 12 3 50 C2 88 34 92 47 50Z", c[0] as string);
      p.detail((x) => {
        trace(x, "M47 50 C34 8 2 12 3 50 C2 88 34 92 47 50Z");
        x.clip();
        x.fillStyle = c[1] as string;
        x.globalAlpha = 0.85;
        for (const [px, py] of [[16, 30], [30, 22], [14, 52], [28, 46], [18, 72], [32, 70], [40, 36]] as const) {
          x.beginPath();
          x.arc(px, py, 3.4, 0, Math.PI * 2);
          x.fill();
        }
      });
      p.line("M43 30 C30 16 14 20 10 34", "#ffffff", 1.8, 0.4);
    });
    p.body(ell(50, 52, 9.5, 12), shade(c[0] as string, 0.08));
    p.shine(46.5, 46, 3.2, 4.5, -20, 0.6);
  },
});

export const flowerCrown = sticker({
  id: "flower-crown", label: "Flower crown", group: "Head wear", defaults: ["#ff8fb8", "#fff0a8", "#7fcf8f"], anchorY: 0.85,
  art(p, c) {
    const curve = "M6 70 Q50 100 94 70";
    p.strokeBody(curve, c[2] as string, 4.4);
    for (const [x, y, rot] of [[20, 78, -40], [36, 87, -20], [64, 87, 20], [80, 78, 40], [50, 90, 0]] as const) {
      at(p, x, y, rot, 1, () => p.body(leaf(0, 0, 0, -14, 5.2), shade(c[2] as string, 0.1), { outlineW: 1 }));
    }
    const flowers: Array<[number, number, number, number]> = [[12, 72, 8.5, 0], [30, 83, 10, 1], [50, 90, 11.5, 0], [70, 83, 10, 1], [88, 72, 8.5, 0]];
    flowers.forEach(([x, y, r, alt], i) => flower5(p, x, y, r, alt ? shade(c[0] as string, 0.28) : (c[0] as string), c[1] as string, i * 17));
    for (const [x, y] of [[22, 66], [41, 79], [59, 79], [78, 66]] as const) p.dot(x, y, 2.6, "#ffffff", 0.9);
  },
});

/** A five-petal flower centred at (x, y) of radius r. */
export function flower5(p: Pen, x: number, y: number, r: number, petal: string, centre: string, rot = 0, n = 5): void {
  for (let i = 0; i < n; i++) {
    const a = rot + (i * 360) / n;
    at(p, x, y, a, 1, () => p.body(ell(0, -r * 0.62, r * 0.42, r * 0.5), petal, { outlineW: 1 }));
  }
  p.body(circ(x, y, r * 0.34), centre, { outlineW: 0.9 });
  p.shine(x - r * 0.1, y - r * 0.12, r * 0.12, r * 0.08, -30, 0.7);
}

export const leafCrown = sticker({
  id: "leaf-crown", label: "Leaf crown", group: "Head wear", defaults: ["#78c77f", "#b6e08a", "#f2c94c"], anchorY: 0.85,
  art(p, c) {
    p.strokeBody("M8 74 Q50 98 92 74", shade(c[0] as string, -0.2), 2.6);
    const n = 9;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const x = 8 + t * 84, y = 74 + Math.sin(t * Math.PI) * 20;
      const slope = Math.cos(t * Math.PI) * -1;
      for (const s of [-1, 1]) {
        at(p, x, y, (t - 0.5) * 70 + 90 * s - 90 + s * 18 + slope * 0, 1, () => {
          p.body(leaf(0, 0, 0, -17, 6), s > 0 ? (c[0] as string) : (c[1] as string), { outlineW: 1 });
          p.line("M0 -2 L0 -14", shade(c[0] as string, -0.3), 0.9, 0.6);
        });
      }
    }
    for (const x of [30, 50, 70]) p.dot(x, 74 + Math.sin(((x - 8) / 84) * Math.PI) * 20, 2.4, c[2] as string, 1);
  },
});

export const daisyCrown = sticker({
  id: "daisy-crown", label: "Daisy crown", group: "Head wear", defaults: ["#ffffff", "#ffd54a", "#7fcf8f"], anchorY: 0.85,
  art(p, c) {
    p.strokeBody("M6 70 Q50 100 94 70", c[2] as string, 4);
    for (const [x, y, r] of [[12, 72, 9], [27, 81, 10], [43, 88, 10], [58, 88, 10], [73, 81, 10], [88, 72, 9]] as const) {
      for (let i = 0; i < 9; i++) {
        at(p, x, y, i * 40, 1, () => p.body(ell(0, -r * 0.62, r * 0.2, r * 0.45), c[0] as string, { outlineW: 0.8, outline: "#cfd8e8" }));
      }
      p.body(circ(x, y, r * 0.3), c[1] as string, { outlineW: 0.8 });
    }
  },
});

export const halo = sticker({
  id: "halo", label: "Halo", group: "Head wear", defaults: ["#ffd75e", "#fff6c9"], anchorY: 0.5,
  art(p, c) {
    p.strokeBody(ell(50, 50, 38, 11), c[0] as string, 7);
    p.line("M18 46 Q50 36 82 46", c[1] as string, 2.2, 0.8);
    p.twinkle(88, 34, 5, c[1] as string, 1);
    p.twinkle(10, 60, 3.4, c[1] as string, 0.9);
  },
});

export const devilHorns = sticker({
  id: "devil-horns", label: "Devil horns", group: "Head wear", defaults: ["#ff4f66", "#ff9aa8"], anchorY: 0.9,
  art(p, c) {
    sym(p, () => {
      p.body("M16 90 C6 66 12 38 36 24 C28 42 30 62 38 88Z", c[0] as string);
      p.line("M18 70 C16 56 20 44 28 36", c[1] as string, 1.8, 0.7);
    });
  },
});

export const unicornHorn = sticker({
  id: "unicorn-horn", label: "Unicorn horn", group: "Head wear", defaults: ["#fff1fb", "#ff9fd0", "#ffd75e"], anchorY: 0.92,
  art(p, c) {
    const horn = "M50 4 C54 20 63 50 66 90 C58 94 42 94 34 90 C37 50 46 20 50 4Z";
    p.body(horn, c[0] as string);
    p.detail((x) => {
      trace(x, horn);
      x.clip();
      x.strokeStyle = c[1] as string;
      x.lineWidth = 5;
      x.globalAlpha = 0.85;
      for (let y = 22; y < 100; y += 14) {
        x.beginPath();
        x.moveTo(26, y + 12);
        x.lineTo(74, y - 12);
        x.stroke();
      }
    });
    p.shine(46, 46, 2, 22, 4, 0.55);
    p.fill(sparkle4(80, 28, 7), c[2] as string, 1);
    p.fill(sparkle4(22, 50, 5), c[2] as string, 1);
  },
});

export const crown = sticker({
  id: "crown", label: "Crown", group: "Head wear", defaults: ["#ffcf40", "#ff5f93", "#6fd3ff"], anchorY: 0.9,
  art(p, c) {
    p.body(roundPoly([[10, 88], [6, 30], [30, 54], [50, 20], [70, 54], [94, 30], [90, 88]], 4), c[0] as string);
    p.body(rrect(10, 76, 80, 14, 5), shade(c[0] as string, -0.05));
    for (const [x, y] of [[6, 28], [50, 17], [94, 28]] as const) p.body(circ(x, y, 5), "#fffbe8", { outlineW: 1 });
    p.body(heart(50, 55, 7), c[1] as string, { outlineW: 1 });
    for (const x of [22, 36, 64, 78]) p.dot(x, 83, 3, x < 50 ? (c[2] as string) : (c[1] as string));
    p.shine(30, 66, 3, 9, 30, 0.45);
  },
});

export const tiara = sticker({
  id: "tiara", label: "Tiara", group: "Head wear", defaults: ["#e6e9f5", "#ff8fc7", "#a8d8ff"], anchorY: 0.9,
  art(p, c) {
    p.strokeBody("M8 88 Q50 36 92 88", c[0] as string, 5);
    p.body(roundPoly([[38, 56], [50, 22], [62, 56]], 4), c[0] as string);
    p.body(heart(50, 40, 7), c[1] as string, { outlineW: 1 });
    for (const [x, y, rr] of [[26, 66, 5], [74, 66, 5], [14, 80, 4]] as const) {
      p.body(roundPoly([[x, y - rr * 1.6], [x + rr, y + rr], [x - rr, y + rr]], 1.5), c[0] as string);
      p.dot(x, y + rr * 0.1, rr * 0.5, c[2] as string);
    }
    p.body(roundPoly([[86, 80 - 6.4], [90, 84], [82, 84]], 1.5), c[0] as string);
    p.dot(86, 81, 2, c[2] as string);
    p.twinkle(50, 14, 5, "#ffffff", 1);
  },
});

export const partyHat = sticker({
  id: "party-hat", label: "Party hat", group: "Head wear", defaults: ["#9b8cff", "#ffd75e", "#ff7fb0"], anchorY: 0.92,
  art(p, c) {
    const cone = "M50 14 L82 90 Q50 98 18 90Z";
    p.body(cone, c[0] as string);
    p.detail((x) => {
      trace(x, cone);
      x.clip();
      x.strokeStyle = c[1] as string;
      x.lineWidth = 6;
      x.globalAlpha = 0.9;
      for (const y of [38, 58, 78]) {
        x.beginPath();
        x.moveTo(10, y + 12);
        x.lineTo(90, y - 12);
        x.stroke();
      }
      x.fillStyle = "#ffffff";
      for (const [dx, dy] of [[44, 54], [58, 70], [38, 78], [52, 34]] as const) {
        x.beginPath();
        x.arc(dx, dy, 2.2, 0, Math.PI * 2);
        x.fill();
      }
    });
    p.body(circ(50, 12, 9), c[2] as string, { grad: 0.6 });
    p.shine(46, 9, 3, 2, -30, 0.6);
  },
});

export const beanie = sticker({
  id: "beanie", label: "Beanie", group: "Head wear", defaults: ["#7ec8e3", "#fff6ee", "#ff8fb0"], anchorY: 0.9,
  art(p, c) {
    p.body("M9 74 C8 30 92 30 91 74Z", c[0] as string);
    p.detail((x) => {
      trace(x, "M9 74 C8 30 92 30 91 74Z");
      x.clip();
      x.strokeStyle = shade(c[0] as string, -0.14);
      x.lineWidth = 1.2;
      x.globalAlpha = 0.6;
      for (let i = -4; i <= 4; i++) {
        x.beginPath();
        x.moveTo(50 + i * 4, 28);
        x.quadraticCurveTo(50 + i * 9, 50, 50 + i * 11, 78);
        x.stroke();
      }
    });
    p.body(rrect(5, 70, 90, 20, 8), c[1] as string);
    p.detail((x) => {
      x.strokeStyle = shade(c[1] as string, -0.16);
      x.lineWidth = 1.2;
      for (let i = 0; i < 12; i++) {
        x.beginPath();
        x.moveTo(12 + i * 7, 73);
        x.lineTo(12 + i * 7, 87);
        x.stroke();
      }
    });
    p.body(circ(50, 26, 11), c[2] as string, { grad: 0.5 });
    p.shine(46, 22, 3.4, 2.2, -30, 0.5);
  },
});

export const santaHat = sticker({
  id: "santa-hat", label: "Santa hat", group: "Head wear", defaults: ["#ff4f5e", "#ffffff"], anchorY: 0.9,
  art(p, c) {
    p.body("M10 78 C12 36 44 14 74 22 C84 25 90 34 90 46 C90 54 86 60 82 62 L90 78Z", c[0] as string);
    p.line("M30 70 C32 48 46 32 64 28", shade(c[0] as string, 0.25), 2.4, 0.5);
    p.body(rrect(4, 72, 92, 19, 9.5), c[1] as string, { outline: "#d8d6e6" });
    p.body(circ(86, 58, 10), c[1] as string, { outline: "#d8d6e6" });
    p.shine(83, 54, 3, 2, -30, 0.6);
  },
});

export const antlers = sticker({
  id: "antlers", label: "Antlers", group: "Head wear", defaults: ["#b07a4a"], anchorY: 0.9,
  art(p, c) {
    sym(p, () => {
      const col = c[0] as string;
      p.strokeBody("M34 90 C30 66 24 50 14 34", col, 5.5);
      p.strokeBody("M28 66 C20 62 12 58 8 50", col, 4.2);
      p.strokeBody("M22 50 C26 38 28 30 26 18", col, 4);
      p.strokeBody("M14 34 C10 28 8 22 8 14", col, 3.4);
    });
  },
});

// ---- clips ----

export const butterflyClip = sticker({
  id: "butterfly-clip", label: "Butterfly clip", group: "Hair clips", defaults: ["#9ad7ff", "#ff9ed8"], anchorY: 0.5,
  art(p, c) {
    sym(p, () => {
      p.body("M48 46 C40 16 8 14 10 38 C11 52 30 56 47 52Z", c[0] as string);
      p.body("M48 54 C42 76 22 90 16 74 C12 62 30 54 47 56Z", c[1] as string);
      p.fill(circ(26, 34, 6.5), "#ffffff", 0.55);
      p.fill(circ(29, 72, 4.5), "#ffffff", 0.5);
    });
    p.body(ell(50, 50, 3.4, 15), "#5b4a73");
    p.line("M49 36 Q42 24 38 22 M51 36 Q58 24 62 22", "#5b4a73", 1.4);
  },
});

export const starClip = sticker({
  id: "star-clip", label: "Star clip", group: "Hair clips", defaults: ["#ffd75e", "#ffffff"], anchorY: 0.5,
  art(p, c) {
    p.body(star(50, 52, 42, 21, 5, -90, 6), c[0] as string);
    p.fill(star(50, 52, 30, 15, 5, -90, 4), c[1] as string, 0.2);
    p.shine(40, 40, 7, 3, -35, 0.7);
    p.twinkle(70, 38, 4, "#ffffff", 0.9);
  },
});

export const heartClip = sticker({
  id: "heart-clip", label: "Heart clip", group: "Hair clips", defaults: ["#ff6f9f", "#ffb8d0"], anchorY: 0.5,
  art(p, c) {
    p.body(heart(50, 50, 40), c[0] as string);
    p.fill(heart(50, 50, 30), c[1] as string, 0.25);
    p.shine(33, 34, 9, 4, -35, 0.7);
  },
});
