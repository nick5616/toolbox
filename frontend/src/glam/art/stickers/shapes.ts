/** Hearts, stars, weather, marks, notes and speech bubbles (SPEC §5.5). */
import { at, circ, cloud, ell, heart, mixHex, roundPoly, shade, sparkle4, speech, star, sticker, UI_FONT } from "./helpers";

export const heartSticker = sticker({
  id: "heart", label: "Heart", group: "Shapes", defaults: ["#ff4f8b"],
  art(p, c) {
    p.body(heart(50, 50, 40), c[0] as string);
    p.shine(32, 34, 9, 4.2, -38, 0.7);
    p.dot(25, 44, 1.8, "#ffffff", 0.7);
  },
});

export const heartOutline = sticker({
  id: "heart-outline", label: "Heart outline", group: "Shapes", defaults: ["#ff7aa8"],
  art(p, c) {
    p.strokeBody(heart(50, 50, 36), c[0] as string, 7);
    p.line("M24 34 Q28 26 36 24", "#ffffff", 2.2, 0.7);
  },
});

export const heartSparkle = sticker({
  id: "heart-sparkle", label: "Sparkle heart", group: "Shapes", defaults: ["#ff7fb6", "#fff0a8"],
  art(p, c) {
    p.body(heart(46, 54, 34), c[0] as string);
    p.shine(32, 40, 8, 3.6, -38, 0.7);
    p.body(sparkle4(78, 24, 15), c[1] as string, { outlineW: 1 });
    p.body(sparkle4(84, 62, 8), c[1] as string, { outlineW: 0.9 });
  },
});

export const starSticker = sticker({
  id: "star", label: "Star", group: "Shapes", defaults: ["#ffd23f"],
  art(p, c) {
    p.body(star(50, 53, 43, 22, 5, -90, 7), c[0] as string);
    p.shine(38, 40, 8, 3.4, -38, 0.7);
  },
});

export const starOutline = sticker({
  id: "star-outline", label: "Star outline", group: "Shapes", defaults: ["#ffc93d"],
  art(p, c) {
    p.strokeBody(star(50, 53, 38, 20, 5, -90, 6), c[0] as string, 7);
  },
});

export const starShooting = sticker({
  id: "star-shooting", label: "Shooting star", group: "Shapes", defaults: ["#ffd23f", "#8fd6ff"],
  art(p, c) {
    for (const [x, y, w] of [[10, 84, 6], [22, 90, 4], [8, 66, 4]] as const) {
      p.strokeBody(`M${x} ${y} L${x + 36} ${y - 30}`, shade(c[1] as string, w === 6 ? 0 : 0.25), w, { outline: false });
    }
    p.body(star(64, 38, 27, 14, 5, -90, 5), c[0] as string);
    p.shine(56, 29, 6, 2.6, -38, 0.7);
  },
});

export const sparkleCluster = sticker({
  id: "sparkle-cluster", label: "Sparkles", group: "Shapes", defaults: ["#fff3a6", "#ffc2e6"],
  art(p, c) {
    p.body(sparkle4(46, 52, 34, 0.2), c[0] as string, { outlineW: 1.2 });
    p.body(sparkle4(80, 24, 17, 0.2), c[1] as string, { outlineW: 1 });
    p.body(sparkle4(78, 78, 13, 0.2), c[1] as string, { outlineW: 1 });
    p.body(sparkle4(18, 20, 10, 0.2), c[0] as string, { outlineW: 0.9 });
    p.shine(44, 44, 4, 1.8, -40, 0.7);
  },
});

export const cloudSticker = sticker({
  id: "cloud", label: "Cloud", group: "Shapes", defaults: ["#ffffff", "#bfe3ff"],
  art(p, c) {
    p.body(cloud(50, 54, 84, 46), c[0] as string, { outline: shade(c[1] as string, -0.1), grad: 0.7 });
    p.fill(ell(50, 71, 30, 5), c[1] as string, 0.5);
    p.shine(32, 46, 7, 3, -25, 0.7);
  },
});

export const rainbow = sticker({
  id: "rainbow", label: "Rainbow", group: "Shapes", defaults: ["#ff6b8b", "#ffe66b", "#7bc8ff"],
  art(p, c) {
    const arcs: Array<[number, string]> = [
      [40, c[0] as string], [32.5, mixHex(c[0] as string, c[1] as string, 0.5)], [25, c[1] as string],
      [17.5, mixHex(c[1] as string, c[2] as string, 0.5)], [10, c[2] as string],
    ];
    for (const [r, col] of arcs) p.strokeBody(arcPath(50, 72, r), col, 8, { cap: "butt", outline: false });
    for (const sx of [-1, 1]) {
      p.body(cloud(50 + sx * 38, 74, 26, 17), "#ffffff", { outline: "#cfe3f5", grad: 0.5 });
    }
  },
});
/** An upper half-circle arc from (cx − r, cy) to (cx + r, cy) over the top, as cubic segments. */
function arcPath(cx: number, cy: number, r: number): string {
  const k = 0.5522847498 * r;
  return `M${cx - r} ${cy}C${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r}C${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy}`;
}

export const moon = sticker({
  id: "moon", label: "Moon", group: "Shapes", defaults: ["#ffe58a", "#fff3c4"],
  art(p, c) {
    p.body("M64 12 C30 14 12 40 18 66 C24 88 52 96 74 82 C46 82 32 60 38 38 C41 26 50 18 64 12Z", c[0] as string);
    p.shine(28, 52, 3.4, 12, 12, 0.45);
    p.line("M27 50 Q30 54 33 50", "#8a6a2a", 1.5);
    p.fill(ell(30, 60, 4, 2.6), "#ff9a8a", 0.5);
    p.fill(sparkle4(80, 30, 9), c[1] as string, 1);
    p.fill(sparkle4(70, 62, 5), c[1] as string, 1);
  },
});

export const sun = sticker({
  id: "sun", label: "Sun", group: "Shapes", defaults: ["#ffc93d", "#ff9f43"],
  art(p, c) {
    for (let i = 0; i < 10; i++) {
      at(p, 50, 50, i * 36, 1, () => p.body(roundPoly([[-5, -33], [5, -33], [0, -47]], 2.5), c[1] as string, { outlineW: 1 }));
    }
    p.body(circ(50, 50, 25), c[0] as string);
    p.eyes(50, 48, 18, 2.6);
    p.blush(50, 56, 30, 3.2, "#ff7a6b", 0.55);
    p.smile(50, 56, 9, "#7a3b2e", 1.4);
    p.shine(41, 38, 7, 3.2, -38, 0.6);
  },
});

export const lightning = sticker({
  id: "lightning", label: "Lightning", group: "Shapes", defaults: ["#ffd93d"],
  art(p, c) {
    p.body(roundPoly([[56, 6], [20, 54], [44, 54], [34, 94], [80, 40], [54, 40], [66, 6]], 3.5), c[0] as string);
    p.shine(46, 28, 3, 10, 30, 0.6);
  },
});

export const exclamation = sticker({
  id: "exclamation", label: "Exclamation", group: "Shapes", defaults: ["#ff5f7e"],
  art(p, c) {
    p.body("M38 10 Q50 4 62 10 Q66 14 65 22 L58 60 Q50 66 42 60 L35 22 Q34 14 38 10Z", c[0] as string);
    p.body(circ(50, 82, 9), c[0] as string);
    p.shine(44, 24, 2.4, 9, 6, 0.6);
    p.shine(47, 79, 3, 2, -30, 0.6);
  },
});

export const question = sticker({
  id: "question", label: "Question", group: "Shapes", defaults: ["#8f7bff"],
  art(p, c) {
    p.strokeBody("M32 30 C32 8 70 8 70 30 C70 46 50 46 50 62", c[0] as string, 11);
    p.body(circ(50, 84, 8.5), c[0] as string);
    p.shine(46, 82, 2.6, 1.8, -30, 0.6);
  },
});

export const musicNotes = sticker({
  id: "music-notes", label: "Music notes", group: "Shapes", defaults: ["#7a6bff", "#ff7fb0"],
  art(p, c) {
    p.body("M38 20 L82 12 L82 62 L70 64 L70 28 L50 32 L50 74 L38 76Z", c[0] as string, { grad: 0.6 });
    p.body(ell(36, 76, 14, 10.5, -18), c[0] as string);
    p.body(ell(68, 66, 14, 10.5, -18), c[1] as string);
    p.shine(32, 72, 5, 2, -30, 0.55);
    p.shine(64, 62, 5, 2, -30, 0.55);
  },
});

export const zzz = sticker({
  id: "zzz", label: "Zzz", group: "Shapes", defaults: ["#7aa7ff"],
  art(p, c) {
    for (const [x, y, s] of [[8, 58, 16], [34, 34, 22], [60, 8, 28]] as const) {
      const d = `M${x} ${y + s * 0.18} L${x + s} ${y + s * 0.18} L${x + s * 0.12} ${y + s * 1.1} L${x + s * 1.14} ${y + s * 1.1}`;
      p.strokeBody(d, c[0] as string, s * 0.22 + 2);
    }
  },
});

// ---- speech bubbles ----

function bubbleSticker(id: string, label: string, text: string, size: number, defaults: [string, string], sk: number) {
  return sticker({
    id, label, group: "Speech", defaults, anchorY: 0.8,
    art(p, c) {
      p.body(speech(50, 44, 44, 31, 30, 90), "#ffffff", { outline: c[0] as string, outlineW: 2.4, grad: 0.4 });
      p.detail((x) => {
        x.fillStyle = c[1] as string;
        x.font = `800 ${size}px ${UI_FONT}`;
        x.textAlign = "center";
        x.textBaseline = "middle";
        x.save();
        x.translate(50, 45);
        x.rotate(sk);
        x.fillText(text, 0, 1);
        x.restore();
      });
      p.twinkle(88, 12, 6, c[0] as string, 1);
    },
  });
}

export const bubbleYay = bubbleSticker("bubble-yay", "Yay bubble", "yay!", 29, ["#ff7fb0", "#ff4f8b"], -0.07);
export const bubbleOmg = bubbleSticker("bubble-omg", "OMG bubble", "omg", 31, ["#9b8cff", "#6a55e8"], 0.05);
export const bubbleCute = bubbleSticker("bubble-cute", "Cute bubble", "cute", 28, ["#64d8c4", "#2fb59e"], -0.04);
