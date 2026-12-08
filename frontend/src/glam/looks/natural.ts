/** Natural glow (12): smooth, even, dewy. Never reshapes (no `shape`). */
import type { GlamLook } from "../types";
import { blush, brows, fx, grade, lips, mk, paint, skin } from "./kit";

const C = "natural" as const;

export const NATURAL_LOOKS: GlamLook[] = [
  mk(C, "Fresh Face", "Light smoothing and even skin", ["natural", "fresh", "everyday"], { skin: skin(0.3, 0.3, 0.1) }),
  mk(C, "No-Makeup Makeup", "Smooth skin, a tinted lip and brushed brows", ["natural", "tinted", "brows"], {
    skin: skin(0.3, 0.25, 0.1),
    makeup: { lips: lips("#d98a8a", "satin", 0.35), brows: brows(0.3) },
  }),
  mk(C, "Dewy", "Fresh, lit-from-within skin", ["natural", "dewy", "glow"], { skin: skin(0.25, 0.2, 0.6) }),
  mk(C, "Sun-Kissed", "Warm light, a dusting of freckles and a flushed nose", ["natural", "warm", "freckles"], {
    skin: skin(0.2, 0.15, 0.2, 0.7),
    makeup: { blush: blush("#f0a07c", "nose", 0.35) },
    paint: [paint("freckles", ["#b8743f"], "matte", 0.5, 11)],
    color: grade("golden-hour", 0.25),
  }),
  mk(C, "Clean Girl", "Glowy skin, a glossy lip and tidy brows", ["natural", "clean", "gloss"], {
    skin: skin(0.3, 0.3, 0.45),
    makeup: { lips: lips("#e8a6a6", "gloss", 0.5), brows: brows(0.5) },
  }),
  mk(C, "Soft Focus", "A gentle bloom, like a smudged lens", ["natural", "soft", "bloom"], {
    skin: skin(0.35, 0.2, 0.2),
    fx: [fx("halation", "screen", 0.5, { colors: ["#ffd9c2"] })],
  }),
  mk(C, "Morning Light", "A soft warm light leak from the edge", ["natural", "light", "warm"], {
    skin: skin(0.2, 0.2, 0.3),
    fx: [fx("light-leak", "screen", 0.45, { colors: ["#ffcf9e", "#ffe9c7"] })],
  }),
  mk(C, "Rosy", "Round apples of rose on the cheeks", ["natural", "blush", "rose"], {
    skin: skin(0.25, 0.35, 0.15),
    makeup: { blush: blush("#ff8fa3", "apple", 0.55) },
  }),
  mk(C, "Glass Skin", "Poreless, glossy and lit", ["natural", "glass", "glow"], {
    skin: skin(0.4, 0.4, 0.8),
    makeup: { highlight: { amount: 0.6, color: "#fff4e6" } },
  }),
  mk(C, "Peachy", "Peach cheeks and a peach lip", ["natural", "peach", "blush"], {
    skin: skin(0.25, 0.25, 0.25),
    makeup: { blush: blush("#ffab91", "apple", 0.5), lips: lips("#ff9e80", "satin", 0.5) },
  }),
  mk(C, "Matte Velvet", "Velvety matte skin and a satin lip", ["natural", "matte", "velvet"], {
    skin: skin(0.45, 0.5, 0, 0.6),
    makeup: { lips: lips("#c06a73", "satin", 0.55) },
  }),
  mk(C, "Golden Hour", "Warm sun, a glowing cheekbone and a little flare", ["natural", "golden", "sunset"], {
    skin: skin(0.2, 0.2, 0.3),
    makeup: { highlight: { amount: 0.5, color: "#ffd9a0" } },
    color: grade("golden-hour", 0.5),
    fx: [fx("lens-flare", "screen", 0.4, { colors: ["#ffd9a0"] })],
  }),
];
