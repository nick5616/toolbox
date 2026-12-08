/** Booth & frames (10): photo strips, instant photos and stickers. */
import type { GlamLook } from "../types";
import { blush, fx, frame, grade, lips, mk, skin, stk } from "./kit";

const C = "booth" as const;

export const BOOTH_LOOKS: GlamLook[] = [
  mk(C, "Photo Strip", "Photo-booth contrast with a flash and a date", ["booth", "strip", "flash"], {
    skin: skin(0.25, 0.2, 0.1),
    color: grade("bleach-bypass", 0.3),
    fx: [fx("flash", "screen", 0.4)],
    frame: frame("date-stamp", ["#ffffff"], "{date}"),
  }),
  mk(C, "Instant", "A classic white frame with the date handwritten", ["booth", "instant", "frame"], {
    skin: skin(0.25, 0.2, 0.15),
    frame: frame("polaroid", ["#ffffff"], "{date}"),
  }),
  mk(C, "Scrapbook", "Taped to the page with doodles around", ["booth", "scrapbook", "stickers"], {
    skin: skin(0.25, 0.2, 0.15),
    stickers: [
      stk("star-outline", "around-head", 0.5, { off: [2.4, -1], colors: ["#ffd54f"], motion: "wiggle" }),
      stk("heart-outline", "around-head", 0.5, { off: [-2.4, 0.4], colors: ["#ff8fb1"], motion: "wiggle" }),
    ],
    frame: frame("scrapbook", ["#f7ecd9", "#ffb3c6"]),
  }),
  mk(C, "Sticker Me", "A white die-cut outline on a pastel page", ["booth", "sticker", "outline"], {
    skin: skin(0.3, 0.2, 0.2),
    color: grade("candy", 0.3),
    frame: frame("sticker-border", ["#ffd6e8", "#ffffff"]),
  }),
  mk(C, "Heart Frame", "Your face inside a big pink heart", ["booth", "heart", "frame"], {
    skin: skin(0.3, 0.25, 0.25),
    makeup: { blush: blush("#ff9db5", "apple", 0.4) },
    fx: [fx("hearts", "screen", 0.4, { colors: ["#ff8fb1", "#ffd1dc"] })],
    frame: frame("heart-vignette", ["#ff8fb1"]),
  }),
  mk(C, "Film Strip", "Sprocket holes down the sides", ["booth", "film", "strip"], {
    skin: skin(0.2, 0.15, 0.1),
    color: grade("warm-film", 0.4),
    frame: frame("film-strip", ["#1a1a1a"]),
  }),
  mk(C, "Cover Star", "A glossy magazine cover with a headline", ["booth", "magazine", "cover"], {
    skin: skin(0.4, 0.3, 0.3),
    makeup: { lips: lips("#d81b60", "gloss", 0.6) },
    frame: frame("magazine", ["#ffffff", "#d81b60"], "STAR OF THE DAY"),
  }),
  mk(C, "Trading Card", "A shiny collectible card with sparkle", ["booth", "card", "holo"], {
    skin: skin(0.3, 0.2, 0.3),
    fx: [fx("sparkles", "screen", 0.5, { colors: ["#ffffff", "#fff3b0"] })],
    frame: frame("trading-card", ["#ffd54f", "#7bdff2"], "RARE FIND"),
  }),
  mk(C, "Retro Window", "A chunky old-computer window around your photo", ["booth", "retro", "window"], {
    skin: skin(0.25, 0.2, 0.15),
    color: grade("vaporwave-mall", 0.3),
    stickers: [stk("cloud", "around-head", 0.6, { off: [2.6, -1.2], colors: ["#ffffff"], motion: "float" })],
    frame: frame("y2k-window", ["#c0c8d8", "#7b8cff"], "glam.exe"),
  }),
  mk(C, "Postcard", "Greetings from somewhere nice", ["booth", "postcard", "travel"], {
    skin: skin(0.25, 0.2, 0.2),
    color: grade("faded-matte", 0.3),
    frame: frame("postcard", ["#fff8ec", "#d9541e"], "Wish you were here"),
  }),
];
