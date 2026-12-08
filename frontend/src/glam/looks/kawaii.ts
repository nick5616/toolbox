/** Kawaii (14): ears, noses and tiny hearts. */
import type { GlamLook } from "../types";
import { blush, eyes, fx, iris, lips, mk, paint, react, shape, skin, stk } from "./kit";

const C = "kawaii" as const;

export const KAWAII_LOOKS: GlamLook[] = [
  mk(C, "Kitty", "Pink cat ears, whiskers and a button nose", ["cat", "cute", "ears"], {
    skin: skin(0.3, 0.2, 0.1),
    makeup: { blush: blush("#ff8fb1", "apple", 0.5) },
    stickers: [
      stk("cat-ears", "head-top", 1, { colors: ["#ffc0d9"], motion: "wiggle" }),
      stk("whiskers", "cheeks", 0.8),
      stk("pink-nose", "nose", 0.5),
    ],
    fx: [fx("sparkles", "around-head", 0.4)],
    reactions: [react("smile", { fx: fx("hearts", "around-head", 0.6) })],
  }),
  mk(C, "Bunny", "Long soft ears, a pink nose and rosy cheeks", ["bunny", "cute", "ears"], {
    skin: skin(0.35, 0.25, 0.15),
    makeup: { blush: blush("#ffb0c4", "apple", 0.5) },
    stickers: [stk("bunny-ears", "head-top", 1, { colors: ["#ffffff", "#ffc0d9"], motion: "bob" }), stk("bunny-nose", "nose", 0.5)],
    fx: [fx("sparkles", "around-head", 0.25, { colors: ["#ffffff"] })],
  }),
  mk(C, "Bear Cub", "Round brown ears and a little dark nose", ["bear", "cute", "ears"], {
    skin: skin(0.3, 0.2, 0.1),
    makeup: { blush: blush("#ffa38f", "apple", 0.4) },
    stickers: [stk("bear-ears", "head-top", 1, { colors: ["#a9744f", "#e2b794"] }), stk("pink-nose", "nose", 0.5, { colors: ["#5c4033"] })],
  }),
  mk(C, "Puppy", "Floppy ears, a wet nose and a tongue when you open wide", ["puppy", "dog", "ears"], {
    skin: skin(0.3, 0.2, 0.1),
    makeup: { blush: blush("#ffa38f", "apple", 0.35) },
    stickers: [stk("puppy-ears", "ears", 1.5, { colors: ["#c8956b"], motion: "wiggle" }), stk("puppy-nose", "nose", 0.55)],
    reactions: [react("mouth-open", { sticker: stk("puppy-tongue", "mouth", 0.8) })],
  }),
  mk(C, "Fox", "Pointed orange ears, whiskers and a sly nose", ["fox", "ears", "orange"], {
    skin: skin(0.3, 0.2, 0.1),
    makeup: { blush: blush("#ffa27a", "apple", 0.4), liner: { color: "#7a3b1c", style: "cat", amount: 0.45 } },
    stickers: [stk("fox-ears", "head-top", 1, { colors: ["#f08a3c", "#fff0dc"] }), stk("whiskers", "cheeks", 0.8, { colors: ["#7a3b1c"] }), stk("pink-nose", "nose", 0.45, { colors: ["#3a2418"] })],
  }),
  mk(C, "Fawn", "Deer ears and a spray of pale spots", ["deer", "fawn", "spots"], {
    skin: skin(0.3, 0.2, 0.15),
    makeup: { blush: blush("#ffb59e", "apple", 0.4) },
    paint: [paint("freckles", ["#fff3e0"], "shimmer", 0.85, 17)],
    stickers: [stk("deer-ears", "head-top", 1, { colors: ["#c8956b", "#f3d9bd"] }), stk("pink-nose", "nose", 0.45, { colors: ["#5c4033"] })],
  }),
  mk(C, "Froggy", "A frog hat and very round cheeks", ["frog", "hat", "green"], {
    skin: skin(0.3, 0.2, 0.1),
    makeup: { blush: blush("#ff9cae", "apple", 0.5) },
    stickers: [stk("frog-hat", "head-top", 1, { colors: ["#7ccf6a", "#ffffff"] })],
  }),
  mk(C, "Chick", "A fluffy chick on your head and sunny cheeks", ["chick", "yellow", "cute"], {
    skin: skin(0.3, 0.2, 0.15),
    makeup: { blush: blush("#ffb074", "apple", 0.45) },
    stickers: [stk("chick", "head-top", 0.9, { motion: "bob" })],
    fx: [fx("sparkles", "around-head", 0.2, { colors: ["#fff3b0"] })],
  }),
  mk(C, "Hamster", "Chubby cheeks and tiny round ears", ["hamster", "cheeks", "cute"], {
    skin: skin(0.35, 0.25, 0.1),
    shape: shape({ cheeks: 0.4 }),
    makeup: { blush: blush("#ffab91", "apple", 0.6) },
    stickers: [stk("bear-ears", "head-top", 0.8, { colors: ["#e8b98a", "#ffd9b8"] }), stk("pink-nose", "nose", 0.45)],
  }),
  mk(C, "Panda", "Black eye patches and round panda ears", ["panda", "black-white", "ears"], {
    skin: skin(0.3, 0.2, 0.1),
    paint: [paint("panda-eyes", ["#1a1a1a"], "matte", 0.85)],
    stickers: [stk("panda-ears", "head-top", 1), stk("pink-nose", "nose", 0.45, { colors: ["#1a1a1a"] })],
  }),
  mk(C, "Big Bow", "One giant ribbon and a flushed cheek", ["bow", "ribbon", "sweet"], {
    skin: skin(0.35, 0.25, 0.2),
    makeup: { blush: blush("#ffb0c4", "apple", 0.5), lips: lips("#ff9db5", "gloss", 0.45) },
    stickers: [stk("big-bow", "head-top", 1.2, { colors: ["#ff8fb1", "#ffc2d6"], motion: "bob" })],
  }),
  mk(C, "Heart Eyes", "Heart-shaped irises and hearts that float up", ["hearts", "eyes", "love"], {
    skin: skin(0.3, 0.2, 0.2),
    eyes: eyes(0.4, 0.1, iris("#ff4d79", "heart", 0.95, "#ff9db5")),
    makeup: { blush: blush("#ff9db5", "apple", 0.45) },
    fx: [fx("hearts", "around-head", 0.5, { speed: 1.2 })],
  }),
  mk(C, "Angel", "A little halo, soft glow and glittering air", ["angel", "halo", "glow"], {
    skin: skin(0.4, 0.3, 0.55),
    makeup: { highlight: { amount: 0.5, color: "#fff6d6" } },
    stickers: [stk("halo", "head-top", 0.9, { motion: "float" }), stk("wings-angel", "shoulders", 2.2, { behind: true })],
    fx: [fx("sparkles", "around-head", 0.4, { colors: ["#fff6d6", "#ffffff"] })],
  }),
  mk(C, "Little Devil", "Tiny horns and fiery red rings in the eyes", ["devil", "horns", "red"], {
    skin: skin(0.3, 0.2, 0.1),
    eyes: eyes(0.3, 0.1, iris("#d32f2f", "ring", 0.85)),
    makeup: { lips: lips("#b71c1c", "satin", 0.5), liner: { color: "#1a0a0a", style: "cat", amount: 0.5 } },
    stickers: [stk("devil-horns", "head-top", 0.9, { colors: ["#e53935"] })],
  }),
];
