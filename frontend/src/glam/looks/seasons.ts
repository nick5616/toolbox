/** Seasons (12): snow, blossoms, pumpkins and confetti. */
import type { GlamLook } from "../types";
import { blush, fx, frame, grade, lips, mk, paint, skin, stk } from "./kit";

const C = "seasons" as const;

export const SEASONS_LOOKS: GlamLook[] = [
  mk(C, "Snow Day", "Falling snow and chilly pink cheeks", ["winter", "snow", "cold"], {
    skin: skin(0.3, 0.25, 0.2),
    makeup: { blush: blush("#ff9aa2", "apple", 0.45), lips: lips("#e8788a", "satin", 0.45) },
    color: grade("cool-film", 0.2),
    fx: [fx("snow", "screen", 0.8, { colors: ["#ffffff"] })],
  }),
  mk(C, "Cozy Winter", "A knit frame, light snow and rosy cheeks", ["winter", "knit", "cozy"], {
    skin: skin(0.3, 0.3, 0.2),
    makeup: { blush: blush("#ff8fa3", "apple", 0.5) },
    fx: [fx("snow", "screen", 0.4, { size: 0.8 })],
    frame: frame("knit", ["#e8d8c8", "#c0504d"]),
  }),
  mk(C, "Twinkle Lights", "Coloured bokeh like a string of party lights", ["winter", "lights", "bokeh"], {
    skin: skin(0.25, 0.2, 0.3),
    color: grade("moonlight", 0.25),
    fx: [fx("bokeh", "screen", 0.8, { size: 1.3, colors: ["#ff5e7e", "#ffd166", "#7bdff2", "#b79cff"] })],
  }),
  mk(C, "Spring Blossom", "Pink blossoms in the air and a soft pastel day", ["spring", "blossom", "pink"], {
    skin: skin(0.35, 0.25, 0.3),
    makeup: { blush: blush("#ffb0c4", "apple", 0.45) },
    stickers: [stk("sakura", "head-top", 0.5, { off: [1.6, 0.3], motion: "bob" })],
    color: grade("soft-pastel", 0.4),
    fx: [fx("petals", "screen", 0.6, { colors: ["#ffc4d6", "#ffe0ea", "#ffffff"] })],
  }),
  mk(C, "Summer Sun", "Sunglasses, freckles and a golden light leak", ["summer", "sunglasses", "sun"], {
    skin: skin(0.2, 0.15, 0.3, 0.65),
    paint: [paint("freckles", ["#b8743f"], "matte", 0.55, 31)],
    stickers: [stk("sunglasses-round", "eyes", 1, { colors: ["#ffcf3f", "#2b2b33"] })],
    color: grade("golden-hour", 0.4),
    fx: [fx("light-leak", "screen", 0.5, { colors: ["#ffb347", "#ffe29a"] })],
  }),
  mk(C, "Beach Day", "Aviators, bubbles and bright sea light", ["summer", "beach", "sea"], {
    skin: skin(0.2, 0.15, 0.3),
    makeup: { lips: lips("#ff8a80", "gloss", 0.45) },
    stickers: [stk("sunglasses-aviator", "eyes", 1, { colors: ["#c9a227", "#1d3557"] })],
    color: grade("teal-orange", 0.25),
    fx: [fx("bubbles", "screen", 0.5, { colors: ["#d6f4ff", "#ffffff"] })],
  }),
  mk(C, "Autumn Leaves", "Falling red and orange leaves, warm and mellow", ["autumn", "leaves", "warm"], {
    skin: skin(0.25, 0.2, 0.2),
    makeup: { lips: lips("#a0522d", "satin", 0.5), blush: blush("#d9825b", "apple", 0.35) },
    color: grade("warm-film", 0.4),
    fx: [fx("leaves", "screen", 0.7, { colors: ["#d9541e", "#f2a33a", "#a63a1b"] })],
  }),
  mk(C, "Pumpkin Spice", "Pumpkin cheeks, a cinnamon lip and amber sparks", ["autumn", "pumpkin", "orange"], {
    skin: skin(0.25, 0.2, 0.2),
    paint: [paint("pumpkin-cheeks", ["#ff8f1f"], "matte", 0.7)],
    makeup: { lips: lips("#b5532a", "satin", 0.55), blush: blush("#e9894b", "draped", 0.4) },
    color: grade("warm-film", 0.3),
    fx: [fx("embers", "around-head", 0.35, { colors: ["#ffb347"] })],
  }),
  mk(C, "Spooky", "Bats, fog and a very dark lip", ["halloween", "bats", "fog"], {
    skin: skin(0.2, 0.15, 0),
    makeup: { lips: lips("#2a0a2e", "matte", 0.85) },
    stickers: [stk("bat", "around-head", 0.55, { off: [2.2, -0.4], motion: "float" }), stk("bat", "around-head", 0.4, { off: [-2.2, -1], motion: "float" }), stk("ghost", "shoulders", 0.8, { off: [2.6, 0], motion: "float" })],
    color: grade("moonlight", 0.3),
    fx: [fx("haze", "screen", 0.5, { colors: ["#b8a6d9"] })],
  }),
  mk(C, "Skeleton", "Painted skull face paint", ["halloween", "skull", "paint"], {
    paint: [paint("skeleton", ["#f5f5f0", "#111111"], "matte", 0.9)],
    makeup: { lips: lips("#1a1a1a", "matte", 0.5) },
  }),
  mk(C, "Valentine", "Red lips, hearts in the air and a heart clip", ["love", "hearts", "red"], {
    skin: skin(0.3, 0.25, 0.25),
    makeup: { lips: lips("#c2185b", "gloss", 0.7), blush: blush("#ff6f91", "apple", 0.5) },
    stickers: [stk("heart-clip", "head-top", 0.5, { off: [1.3, 0.4], colors: ["#ff4d79"] })],
    fx: [fx("hearts", "around-head", 0.55, { colors: ["#ff4d79", "#ff9db5"] })],
  }),
  mk(C, "New Year", "A party hat, confetti and a sparkle border", ["party", "confetti", "newyear"], {
    skin: skin(0.25, 0.2, 0.3),
    makeup: { lips: lips("#d81b60", "shimmer", 0.6) },
    stickers: [stk("party-hat", "head-top", 0.9, { colors: ["#ffd700", "#ff5e8e"], motion: "bob" })],
    fx: [fx("confetti", "screen", 0.8, { colors: ["#ffd700", "#ff5e8e", "#7bdff2", "#ffffff"] })],
    frame: frame("sparkle-border", ["#ffd700"]),
  }),
];
