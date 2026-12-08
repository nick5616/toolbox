/** Full glam (12): lips, liner, lashes, the works. */
import { look, op } from "@/grade/looks/build";
import type { GlamLook } from "../types";
import { blush, brows, fx, grade, gradeRecipe, lashes, liner, lips, mk, shadow, shape, skin } from "./kit";

const C = "glam" as const;

/** Nearly mono, reds kept (the lips are drawn before the colour look, so it spares red). */
const hollywood = gradeRecipe(
  look({
    id: "old-hollywood",
    name: "Old Hollywood",
    tier: "mine",
    blurb: "Silver screen: nearly mono, reds kept",
    ops: [
      op("balance", { contrast: 1.15, saturation: 0.3 }),
      op("hsl", { sat: [0.9, 0, 0, 0, 0, 0.3] }),
      op("grain", { size: 1.4, colored: 0 }, { amount: 0.4 }),
      op("vignette", { size: 0.55, softness: 0.7, roundness: 0.5 }, { amount: 0.4 }),
    ],
  }).recipe,
  0.8,
);

export const GLAM_LOOKS: GlamLook[] = [
  mk(C, "Red Carpet", "Red matte lip, a sharp wing and sculpted cheeks", ["glam", "red", "wing"], {
    skin: skin(0.35, 0.3, 0.2),
    makeup: { lips: lips("#c1121f", "matte", 0.85), liner: liner("#111111", "wing", 0.75), lashes: lashes("natural", 0.5), contour: { amount: 0.35 } },
  }),
  mk(C, "Smoky Night", "Charcoal smoke, a nude lip and spiky lashes", ["glam", "smoky", "night"], {
    skin: skin(0.3, 0.25, 0.1),
    makeup: {
      shadow: shadow(["#2b2b33", "#5a5560", "#8f8590"], "smoky", 0.85, 0.1),
      lips: lips("#c9a08f", "satin", 0.5),
      liner: liner("#000000", "tight", 0.6),
      lashes: lashes("spiky", 0.6),
    },
  }),
  mk(C, "Cut Crease", "Two-tone shadow with a crisp crease", ["glam", "shadow", "crease"], {
    skin: skin(0.3, 0.25, 0.15),
    makeup: { shadow: shadow(["#7b4b94", "#e8c07d"], "cut-crease", 0.8, 0.3), liner: liner("#1b1030", "tight", 0.5), lashes: lashes("doll", 0.6) },
  }),
  mk(C, "Nude Gloss", "A soft nude lip with a wet shine", ["glam", "nude", "gloss"], {
    skin: skin(0.3, 0.3, 0.3),
    makeup: { lips: lips("#d8a08c", "gloss", 0.7), highlight: { amount: 0.35, color: "#ffe9d6" }, lashes: lashes("natural", 0.4) },
  }),
  mk(C, "Berry Stain", "A berry-stained lip and flushed cheeks", ["glam", "berry", "stain"], {
    skin: skin(0.3, 0.3, 0.2),
    makeup: { lips: lips("#8e2a56", "satin", 0.6), blush: blush("#b8426a", "draped", 0.4), lashes: lashes("natural", 0.4) },
  }),
  mk(C, "Bronze Goddess", "Bronze lids, a golden highlight, warm sun", ["glam", "bronze", "gold"], {
    skin: skin(0.25, 0.2, 0.35),
    makeup: {
      shadow: shadow(["#8d5524", "#c68642", "#e0ac69"], "wash", 0.75, 0.5),
      highlight: { amount: 0.7, color: "#ffd27f" },
      contour: { amount: 0.4 },
      lips: lips("#b86b4b", "gloss", 0.55),
    },
    color: grade("warm-film", 0.35),
  }),
  mk(C, "Siren Eyes", "A long cat liner and a slightly slimmer face", ["glam", "cat-eye", "siren"], {
    skin: skin(0.3, 0.25, 0.15),
    shape: shape({ faceSlim: 0.2 }),
    makeup: { liner: liner("#1a1a1a", "cat", 0.8), lashes: lashes("spiky", 0.7), lips: lips("#b9786f", "satin", 0.5) },
  }),
  mk(C, "Old Hollywood", "Red lips, a wing and a silver-screen look", ["glam", "classic", "red"], {
    skin: skin(0.4, 0.3, 0.15),
    makeup: { lips: lips("#b0121b", "matte", 0.9), liner: liner("#0a0a0a", "wing", 0.7), brows: brows(0.5) },
    color: hollywood,
  }),
  mk(C, "Disco Glam", "Shimmer lips, glitter liner and sparkle", ["glam", "disco", "glitter"], {
    skin: skin(0.25, 0.2, 0.4),
    makeup: {
      lips: lips("#e0457b", "shimmer", 0.75),
      liner: liner("#ffd700", "glitter", 0.8),
      shadow: shadow(["#f7c6ff", "#9fe3ff"], "halo", 0.6, 0.8),
    },
    fx: [fx("sparkles", "around-head", 0.6, { colors: ["#fff3b0", "#ffffff"] }), fx("sparkles", "highlights", 0.5)],
  }),
  mk(C, "Champagne", "Champagne lids, a pearly highlight, a bare lip", ["glam", "champagne", "pearl"], {
    skin: skin(0.3, 0.25, 0.4),
    makeup: {
      shadow: shadow(["#e8d4b0", "#f5e6c8"], "wash", 0.6, 0.6),
      highlight: { amount: 0.7, color: "#f7e7ce" },
      lips: lips("#d9a38e", "gloss", 0.5),
    },
  }),
  mk(C, "Plum Noir", "Plum lips and a dusky violet smoke", ["glam", "plum", "dark"], {
    skin: skin(0.3, 0.25, 0.1),
    makeup: {
      lips: lips("#4a1942", "matte", 0.8),
      shadow: shadow(["#2d1b3d", "#5b2a72"], "smoky", 0.7, 0.1),
      liner: liner("#0b0610", "wing", 0.7),
      brows: brows(0.4),
    },
  }),
  mk(C, "Coral Pop", "A bright coral lip and a sunny flush", ["glam", "coral", "bright"], {
    skin: skin(0.3, 0.3, 0.25),
    makeup: {
      lips: lips("#ff6f61", "satin", 0.8),
      blush: blush("#ff8a7a", "apple", 0.5),
      shadow: shadow(["#ffb199"], "wash", 0.4, 0.2),
      lashes: lashes("natural", 0.5),
    },
  }),
];
