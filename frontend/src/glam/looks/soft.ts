/** Soft & pastel (12): pastel, hazy and sweet. */
import type { GlamLook } from "../types";
import { blush, eyes, fx, grade, hair, iris, lashes, lips, mk, paint, shadow, shape, skin, stk } from "./kit";

const C = "soft" as const;

export const SOFT_LOOKS: GlamLook[] = [
  mk(C, "Strawberry Milk", "Pink cheeks, a glossy pink lip and a milky haze", ["soft", "pink", "milk"], {
    skin: skin(0.4, 0.3, 0.3),
    makeup: { blush: blush("#ffb3c6", "apple", 0.55), lips: lips("#ff9db5", "gloss", 0.5) },
    color: grade("soft-pastel", 0.4),
    fx: [fx("sparkles", "around-head", 0.2, { colors: ["#ffd1dc", "#ffffff"] })],
  }),
  mk(C, "Cloud Nine", "A pale haze and pastel colour", ["soft", "cloud", "haze"], {
    skin: skin(0.4, 0.3, 0.25),
    color: grade("soft-pastel", 0.6),
    fx: [fx("haze", "screen", 0.5, { colors: ["#e8f0ff"] })],
  }),
  mk(C, "Peach Fuzz", "Peach blush, a peach lip and a soft glow", ["soft", "peach", "fuzzy"], {
    skin: skin(0.4, 0.3, 0.3, 0.4),
    makeup: { blush: blush("#ffcbb5", "apple", 0.55), lips: lips("#ffb69e", "satin", 0.5) },
    fx: [fx("haze", "screen", 0.35, { colors: ["#ffd9c7"] })],
  }),
  mk(C, "Lavender Haze", "Violet lids, a lilac lip and a dreamy fog", ["soft", "lavender", "haze"], {
    skin: skin(0.35, 0.25, 0.2),
    makeup: { shadow: shadow(["#c9b3ff"], "wash", 0.5, 0.3), lips: lips("#d7a6e0", "satin", 0.5) },
    color: grade("soft-pastel", 0.6),
    fx: [fx("haze", "screen", 0.5, { colors: ["#d9c2ff"] })],
  }),
  mk(C, "Cotton Candy", "Pink-to-blue hair and sugary cheeks", ["soft", "candy", "hair"], {
    skin: skin(0.35, 0.25, 0.25),
    hair: hair("#ffb3d9", "ombre", 0.75, 0.35, "#a8d8ff"),
    makeup: { blush: blush("#ffa6c9", "apple", 0.5) },
    color: grade("soft-pastel", 0.4),
  }),
  mk(C, "Bunny Blush", "Draped pink blush and tiny bunny ears", ["soft", "bunny", "blush"], {
    skin: skin(0.35, 0.3, 0.25),
    makeup: { blush: blush("#ffb0c4", "draped", 0.65), lips: lips("#ffa3b8", "satin", 0.4) },
    stickers: [stk("bunny-ears", "head-top", 0.7, { colors: ["#ffd1dc", "#ffa6c0"] })],
  }),
  mk(C, "Marshmallow", "Squishy-soft skin and a barely-there pink", ["soft", "marshmallow", "smooth"], {
    skin: skin(0.5, 0.4, 0.3, 0.35),
    makeup: { lips: lips("#ffc2cf", "matte", 0.4) },
    color: grade("faded-matte", 0.3),
    fx: [fx("sparkles", "around-head", 0.2, { colors: ["#ffffff"] })],
  }),
  mk(C, "Baby Blue", "Powder-blue lids and a cool pastel mood", ["soft", "blue", "powder"], {
    skin: skin(0.35, 0.25, 0.2),
    makeup: { shadow: shadow(["#a8d8ff", "#d6ecff"], "wash", 0.6, 0.3), lips: lips("#ffc1d6", "satin", 0.45) },
    eyes: eyes(0.3, 0.1, iris("#9fd3ff", "tint", 0.35)),
    color: grade("soft-pastel", 0.45),
  }),
  mk(C, "Mint Choco", "Mint lids and a cocoa lip", ["soft", "mint", "chocolate"], {
    skin: skin(0.35, 0.3, 0.2),
    makeup: { shadow: shadow(["#b5ead7", "#8d6e63"], "wash", 0.6, 0.2), lips: lips("#8d5a4b", "satin", 0.6) },
    color: grade("faded-matte", 0.3),
  }),
  mk(C, "Sakura", "Cherry-blossom petals on a pink-tinted day", ["soft", "sakura", "petals"], {
    skin: skin(0.35, 0.3, 0.25),
    makeup: { blush: blush("#ffb7c5", "apple", 0.5) },
    paint: [paint("petals", ["#ffc4d6"], "shimmer", 0.5, 4)],
    color: grade("soft-pastel", 0.5),
    fx: [fx("petals", "around-head", 0.6, { colors: ["#ffc4d6", "#ffe0ea"] })],
  }),
  mk(C, "Honey Glow", "Golden skin, a honey lip and warm bokeh", ["soft", "honey", "golden"], {
    skin: skin(0.3, 0.25, 0.5),
    makeup: { highlight: { amount: 0.6, color: "#ffd98e" }, lips: lips("#e8a35a", "gloss", 0.5) },
    color: grade("golden-hour", 0.25),
    fx: [fx("bokeh", "screen", 0.4, { colors: ["#ffd98e", "#ffe9b8"] })],
  }),
  mk(C, "Dreamy Doll", "Slightly bigger eyes, doll lashes and a pastel veil", ["soft", "doll", "dreamy"], {
    skin: skin(0.4, 0.3, 0.3),
    shape: shape({ eyes: 0.2 }),
    makeup: { lashes: lashes("doll", 0.7), blush: blush("#ffb0c4", "apple", 0.45) },
    eyes: eyes(0.5, 0.1),
    color: grade("soft-pastel", 0.4),
  }),
];
