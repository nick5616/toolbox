/** Doll & porcelain (10): big eyes, rosebud lips, bows. */
import { look, op } from "@/grade/looks/build";
import type { GlamLook } from "../types";
import { blush, eyes, fx, frame, grade, gradeRecipe, iris, lashes, liner, lips, mk, paint, shadow, shape, skin, stk } from "./kit";

const C = "doll" as const;

/** A faded cameo: a little less colour, a soft rose split and a gentle vignette. */
const cameo = gradeRecipe(
  look({
    id: "cameo",
    name: "Cameo",
    tier: "mine",
    blurb: "Soft vignette and a rosy fade",
    ops: [
      op("balance", { saturation: 0.85, contrast: 0.95, exposure: 0.05 }),
      op("split", { shadow: "#5a3a4a", highlight: "#ffd9e0", balance: 0 }, { amount: 0.5 }),
      op("vignette", { size: 0.5, softness: 0.85, roundness: 0.6 }, { amount: 0.55 }),
    ],
  }).recipe,
  0.7,
);

export const DOLL_LOOKS: GlamLook[] = [
  mk(C, "Porcelain", "Smooth, even skin and a rosy lip", ["doll", "porcelain", "smooth"], {
    skin: skin(0.7, 0.5, 0.2, 0.4),
    makeup: { lips: lips("#e07a8e", "satin", 0.5), blush: blush("#f5a3b3", "apple", 0.3) },
  }),
  mk(C, "Big-Eye Doll", "Bigger eyes with a bright catchlight", ["doll", "big-eyes", "sparkle"], {
    skin: skin(0.5, 0.35, 0.25),
    shape: shape({ eyes: 0.45 }),
    eyes: eyes(0.8, 0.15),
    makeup: { lashes: lashes("doll", 0.7) },
  }),
  mk(C, "Button Nose", "A smaller nose and a pink-tipped flush", ["doll", "nose", "blush"], {
    skin: skin(0.4, 0.3, 0.2),
    shape: shape({ nose: -0.4 }),
    makeup: { blush: blush("#ff9aa8", "nose", 0.5) },
  }),
  mk(C, "Rosebud Lips", "Small, ombre lips like a rosebud", ["doll", "lips", "ombre"], {
    skin: skin(0.45, 0.35, 0.2),
    shape: shape({ lips: -0.2 }),
    makeup: { lips: lips("#d6456b", "ombre", 0.8, "#f6a1b6") },
  }),
  mk(C, "Lash Queen", "Fluttery doll lashes and soft liner", ["doll", "lashes", "liner"], {
    skin: skin(0.4, 0.3, 0.2),
    makeup: { lashes: lashes("doll", 1), liner: liner("#3a2a2a", "puppy", 0.5), shadow: shadow(["#e8c9c0"], "wash", 0.4) },
    eyes: eyes(0.4, 0.1),
  }),
  mk(C, "Painted Freckles", "Hand-painted freckles over soft skin", ["doll", "freckles", "paint"], {
    skin: skin(0.4, 0.3, 0.2),
    paint: [paint("freckles", ["#c97b5a"], "matte", 0.8, 21)],
    makeup: { blush: blush("#ffa6b3", "apple", 0.35) },
  }),
  mk(C, "Music Box", "Pastel colour, doll lashes and a little tune", ["doll", "pastel", "frame"], {
    skin: skin(0.5, 0.35, 0.25),
    makeup: { lashes: lashes("doll", 0.7), blush: blush("#ffb0c4", "apple", 0.45) },
    color: grade("soft-pastel", 0.5),
    stickers: [stk("music-notes", "around-head", 0.6, { off: [2.3, -0.8], motion: "float", colors: ["#c9a6e8"] })],
    frame: frame("postcard", ["#fff4f7"]),
  }),
  mk(C, "Cameo", "A soft vignette and a rose lip, like an old portrait", ["doll", "vintage", "rose"], {
    skin: skin(0.55, 0.4, 0.1, 0.4),
    makeup: { lips: lips("#b85a6c", "matte", 0.55) },
    color: cameo,
  }),
  mk(C, "Tea Party", "Heart-shaped blush and a ribbon bow", ["doll", "bow", "heart"], {
    skin: skin(0.45, 0.35, 0.25),
    makeup: { blush: blush("#ffa6b8", "heart", 0.6), lips: lips("#f08ca4", "satin", 0.5) },
    stickers: [stk("bow", "head-top", 0.8, { colors: ["#ffb3c6", "#ff8fb1"] })],
  }),
  mk(C, "Pinafore", "A big bow, a daisy and rosy cheeks", ["doll", "sweet", "daisy"], {
    skin: skin(0.5, 0.35, 0.2),
    makeup: { lashes: lashes("doll", 0.5), blush: blush("#ffb0c0", "apple", 0.45) },
    eyes: eyes(0.4, 0.1, iris("#8c6a4f", "tint", 0.25)),
    stickers: [stk("bow", "head-top", 0.9, { colors: ["#ffffff", "#e8d8ff"] }), stk("daisy", "shoulders", 0.35, { off: [-1.8, 0] })],
    fx: [fx("sparkles", "around-head", 0.2, { colors: ["#ffffff"] })],
  }),
];
