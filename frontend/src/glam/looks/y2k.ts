/** Y2K & sparkle (12): glitter, chrome and butterfly clips. */
import type { GlamLook } from "../types";
import { blush, eyes, fx, frame, grade, lips, liner, mk, paint, shadow, skin, stk } from "./kit";

const C = "y2k" as const;

export const Y2K_LOOKS: GlamLook[] = [
  mk(C, "Chrome Heart", "A chrome bubble frame, a silver heart and glitter dust", ["y2k", "chrome", "heart"], {
    skin: skin(0.3, 0.2, 0.4),
    makeup: { lips: lips("#e8c2e8", "gloss", 0.6), highlight: { amount: 0.5, color: "#e6f0ff" } },
    stickers: [stk("heart-sparkle", "cheeks", 0.6, { colors: ["#c0c8d8", "#8fa0c8"], motion: "pulse" })],
    fx: [fx("glitter-dust", "around-head", 0.5, { colors: ["#e6f0ff", "#ffffff"] })],
    frame: frame("chrome-bubble", ["#c0c8d8", "#e6f0ff"]),
  }),
  mk(C, "Butterfly Clips", "Tiny butterfly clips and a shimmer of glitter", ["y2k", "butterfly", "clips"], {
    skin: skin(0.3, 0.2, 0.35),
    makeup: { lips: lips("#ff9ecb", "gloss", 0.55), shadow: shadow(["#c9b3ff"], "wash", 0.4, 0.5) },
    stickers: [stk("butterfly-clip", "ears", 0.5, { colors: ["#ff9ecb", "#9fd8ff"], motion: "wiggle" })],
    fx: [fx("sparkles", "around-head", 0.4, { colors: ["#ffffff", "#ffd1f0"] })],
  }),
  mk(C, "Lip Gloss Era", "The glossiest pink lip, with a sparkle", ["y2k", "gloss", "pink"], {
    skin: skin(0.35, 0.25, 0.4),
    makeup: { lips: lips("#ff7eb6", "gloss", 0.9), shadow: shadow(["#ffc6e0"], "wash", 0.45, 0.6) },
    fx: [fx("sparkles", "mouth", 0.3, { colors: ["#ffffff", "#ffd1f0"] })],
  }),
  mk(C, "Frosted", "Icy blue lids, a pearly highlight and a cool mood", ["y2k", "frosted", "blue"], {
    skin: skin(0.35, 0.25, 0.4),
    makeup: {
      shadow: shadow(["#bfe3ff", "#e8f4ff"], "wash", 0.8, 0.7),
      lips: lips("#f5d0e8", "gloss", 0.6),
      highlight: { amount: 0.6, color: "#dff0ff" },
    },
    color: grade("soft-pastel", 0.3),
  }),
  mk(C, "Bling", "Sparkles on every bright spot", ["y2k", "bling", "sparkle"], {
    skin: skin(0.3, 0.2, 0.5),
    makeup: { highlight: { amount: 0.8, color: "#ffffff" } },
    fx: [fx("sparkles", "highlights", 0.8, { size: 1.2, colors: ["#ffffff", "#fff3b0"] })],
  }),
  mk(C, "Pixel Babe", "An 8-bit frame, candy colour and pixel stars", ["y2k", "pixel", "retro"], {
    skin: skin(0.3, 0.2, 0.2),
    makeup: { lips: lips("#ff5fa2", "matte", 0.6) },
    color: grade("candy", 0.3),
    fx: [fx("stars", "screen", 0.4, { size: 0.8, colors: ["#fff3b0", "#7bdff2"] })],
    frame: frame("pixel", ["#ff5fa2", "#7bdff2"]),
  }),
  mk(C, "Star Freckles", "Little golden stars scattered over the cheeks", ["y2k", "freckles", "stars"], {
    skin: skin(0.3, 0.2, 0.3),
    paint: [paint("freckles-star", ["#ffd54f"], "glitter", 0.85, 5)],
    makeup: { blush: blush("#ffa6c0", "apple", 0.35) },
  }),
  mk(C, "Glitter Bomb", "Glitter on the lids, the cheeks and in the air", ["y2k", "glitter", "party"], {
    skin: skin(0.25, 0.2, 0.4),
    makeup: { shadow: shadow(["#ff9ee6", "#9fe8ff"], "halo", 0.7, 1), liner: liner("#ff5fc8", "glitter", 0.8) },
    paint: [paint("sequins", ["#ffd1f0", "#c9f2ff"], "glitter", 0.75, 9)],
    fx: [fx("glitter-dust", "around-head", 0.9, { colors: ["#ffffff", "#ff9ee6", "#9fe8ff"] }), fx("sparkles", "screen", 0.4)],
  }),
  mk(C, "Iridescent", "A holographic sheen over the highest points", ["y2k", "holo", "pearl"], {
    skin: skin(0.3, 0.2, 0.4),
    makeup: { highlight: { amount: 0.7, color: "#f0d9ff" } },
    paint: [paint("holo-highlight", ["#bfa6ff", "#9ff3e6", "#ffb3e6"], "shimmer", 0.7)],
    eyes: eyes(0.5, 0.1),
  }),
  mk(C, "Flip Phone", "A grainy low-fi look with a date stamp", ["y2k", "lofi", "date"], {
    skin: skin(0.25, 0.15, 0.1),
    color: grade("lomo", 0.35),
    frame: frame("date-stamp", ["#ff9a3c"], "{date}"),
  }),
  mk(C, "Rhinestones", "Tiny gems around the eyes and a glittery liner", ["y2k", "gems", "rhinestones"], {
    skin: skin(0.3, 0.2, 0.3),
    paint: [paint("rhinestones", ["#ffffff", "#ffb3e6"], "glitter", 0.9, 14), paint("pearl-dots", ["#fff4fb"], "shimmer", 0.6, 3)],
    makeup: { liner: liner("#ff9ee6", "glitter", 0.6), lips: lips("#ffb3d9", "gloss", 0.5) },
  }),
  mk(C, "Disco Ball", "Mirror-ball bokeh and glitter dust", ["y2k", "disco", "bokeh"], {
    skin: skin(0.25, 0.2, 0.35),
    color: grade("miami-neon", 0.25),
    fx: [
      fx("bokeh", "screen", 0.6, { size: 1.4, colors: ["#ff7ad9", "#7bdff2", "#ffe066", "#c9a6ff"] }),
      fx("glitter-dust", "screen", 0.5, { colors: ["#ffffff", "#e6f0ff"] }),
    ],
  }),
];
