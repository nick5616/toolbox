/** Dreamy & film (12): the Color Grader's looks, a light leak, a bloom or a frame. */
import type { GlamLook } from "../types";
import { blush, eyes, fx, frame, grade, mk, skin } from "./kit";

const C = "dreamy" as const;

export const DREAMY_LOOKS: GlamLook[] = [
  mk(C, "Disposable", "A harsh flash and a date in the corner", ["film", "flash", "date"], {
    skin: skin(0.15, 0.1, 0.1),
    color: grade("lomo", 0.4),
    fx: [fx("flash", "screen", 0.7)],
    frame: frame("date-stamp", ["#ff9a3c"], "{date}"),
  }),
  mk(C, "Instant Photo", "A white instant-photo frame with faded colour", ["film", "instant", "faded"], {
    skin: skin(0.2, 0.15, 0.15),
    color: grade("faded-matte", 0.5),
    frame: frame("polaroid", ["#fffaf0"]),
  }),
  mk(C, "Super 8", "Orange home-movie colour, dust and flicker", ["film", "super8", "vintage"], {
    skin: skin(0.15, 0.1, 0.1),
    color: grade("seventies-slide", 0.6),
    fx: [fx("film-dust", "screen", 0.6), fx("light-leak", "screen", 0.3, { colors: ["#ff8a3c"] })],
  }),
  mk(C, "Halation Dream", "Red-orange glow bleeding off every highlight", ["film", "halation", "glow"], {
    skin: skin(0.3, 0.2, 0.35),
    color: grade("soft-pastel", 0.3),
    fx: [fx("halation", "screen", 0.8, { colors: ["#ff6a3d"] })],
  }),
  mk(C, "Haze", "A milky haze and lifted blacks", ["film", "haze", "faded"], {
    skin: skin(0.3, 0.2, 0.2),
    color: grade("faded-matte", 0.4),
    fx: [fx("haze", "screen", 0.7)],
  }),
  mk(C, "Lens Bloom", "A warm flare across the lens and a soft bloom", ["film", "flare", "bloom"], {
    skin: skin(0.25, 0.2, 0.3),
    color: grade("warm-film", 0.3),
    fx: [fx("lens-flare", "screen", 0.6, { colors: ["#ffd9a0"] }), fx("halation", "screen", 0.4)],
  }),
  mk(C, "Bokeh Night", "Blue evening and glowing warm bokeh", ["film", "bokeh", "night"], {
    skin: skin(0.25, 0.2, 0.3),
    color: grade("moonlight", 0.4),
    fx: [fx("bokeh", "screen", 0.8, { size: 1.5, colors: ["#ffcf7a", "#ff9ee6", "#9fd8ff"] })],
  }),
  mk(C, "Rainbow Leak", "Coloured light leaking in from the edge", ["film", "rainbow", "leak"], {
    skin: skin(0.2, 0.15, 0.2),
    fx: [fx("light-leak", "screen", 0.6, { colors: ["#ff5e8e", "#ffd166", "#7bdff2"] }), fx("rainbow", "screen", 0.3)],
  }),
  mk(C, "Film Noir", "Deep black and white with drifting dust", ["film", "noir", "mono"], {
    skin: skin(0.3, 0.2, 0.05),
    eyes: eyes(0.3, 0.1),
    color: grade("noir", 0.8),
    fx: [fx("film-dust", "screen", 0.4)],
  }),
  mk(C, "Vintage Rose", "Faded print colour with a rose cheek", ["film", "rose", "vintage"], {
    skin: skin(0.3, 0.25, 0.15),
    makeup: { blush: blush("#d9798d", "apple", 0.4) },
    color: grade("faded-matte", 0.5),
    fx: [fx("film-dust", "screen", 0.3)],
  }),
  mk(C, "35mm", "Warm, grainy colour and a little dust", ["film", "35mm", "grain"], {
    skin: skin(0.15, 0.1, 0.1, 0.7),
    color: grade("warm-film", 0.6),
    fx: [fx("film-dust", "screen", 0.3)],
  }),
  mk(C, "Hazy Summer", "Golden haze and a soft sunny leak", ["film", "summer", "haze"], {
    skin: skin(0.25, 0.2, 0.3),
    color: grade("golden-hour", 0.4),
    fx: [fx("haze", "screen", 0.4, { colors: ["#ffe2b8"] }), fx("light-leak", "screen", 0.3, { colors: ["#ffb347"] })],
  }),
];
