/** Moods (12): looks that react to each face's expression. Reactions show only on faces whose mood is on. */
import type { GlamLook } from "../types";
import { blush, fx, lips, mk, react, skin, stk } from "./kit";

const C = "moods" as const;

const PARTY_HAT = stk("party-hat", "head-top", 0.9, { motion: "bob" });
const CONFETTI = fx("confetti", "around-head", 0.7, { speed: 1.2 });

export const MOODS_LOOKS: GlamLook[] = [
  mk(C, "Smile Hearts", "Smile and hearts float around your head", ["moods", "smile", "hearts"], {
    skin: skin(0.25, 0.2, 0.2),
    reactions: [react("smile", { fx: fx("hearts", "around-head", 0.7) })],
  }),
  mk(C, "Kiss Kiss", "Blow a kiss and hearts stream from your lips", ["moods", "kiss", "hearts"], {
    skin: skin(0.25, 0.2, 0.2),
    makeup: { lips: lips("#ff6f9c", "gloss", 0.5) },
    reactions: [react("kiss", { fx: fx("hearts", "mouth", 0.8, { speed: 1.2 }), sticker: stk("kiss-mark", "cheeks", 0.6) })],
  }),
  mk(C, "Rainbow Mouth", "Open wide and a rainbow comes out", ["moods", "mouth", "rainbow"], {
    skin: skin(0.2, 0.15, 0.15),
    reactions: [react("mouth-open", { fx: fx("rainbow", "mouth", 0.8) })],
  }),
  mk(C, "Wink Star", "Wink and a star twinkles by your eye", ["moods", "wink", "star"], {
    skin: skin(0.25, 0.2, 0.2),
    reactions: [react("wink", { fx: fx("sparkles", "eyes", 0.6, { colors: ["#fff3b0", "#ffffff"] }), sticker: stk("star", "left-eye", 0.6, { off: [0, -0.6], motion: "pulse" }) })],
  }),
  mk(C, "Sleepy", "Close your eyes: zzz, a moon and a few stars", ["moods", "sleep", "night"], {
    skin: skin(0.3, 0.2, 0.15),
    reactions: [
      react("eyes-closed", { sticker: stk("zzz", "head-top", 0.8, { off: [1.6, 0], motion: "float" }), fx: fx("stars", "around-head", 0.4, { colors: ["#e6ecff", "#fff3b0"] }) }),
      react("eyes-closed", { sticker: stk("moon", "head-top", 0.7, { off: [-1.8, 0.2], colors: ["#fff3b0"] }) }),
    ],
  }),
  mk(C, "Surprise!", "Raise your brows for an exclamation mark and a burst", ["moods", "surprise", "brows"], {
    skin: skin(0.25, 0.2, 0.15),
    reactions: [react("brows-up", { sticker: stk("exclamation", "head-top", 0.8, { motion: "pulse" }), fx: fx("stars", "around-head", 0.8, { size: 1.2, colors: ["#fff3b0", "#ff9ee6"] }) })],
  }),
  mk(C, "Cheeky", "Puff your cheeks for blush stickers and bubbles", ["moods", "cheeks", "bubbles"], {
    skin: skin(0.25, 0.2, 0.15),
    makeup: { blush: blush("#ffa6b8", "apple", 0.3) },
    reactions: [react("cheek-puff", { sticker: stk("blush-sticker", "cheeks", 0.8), fx: fx("bubbles", "cheeks", 0.7) })],
  }),
  mk(C, "Giggles", "Laugh and confetti rains down", ["moods", "laugh", "confetti"], {
    skin: skin(0.25, 0.2, 0.2),
    reactions: [react("smile", { fx: fx("confetti", "around-head", 0.7) }), react("mouth-open", { fx: fx("confetti", "around-head", 0.7) })],
  }),
  mk(C, "Tilted Halo", "Tilt your head and a halo and sparkles follow", ["moods", "tilt", "halo"], {
    skin: skin(0.3, 0.2, 0.3),
    reactions: [react("head-tilt", { sticker: stk("halo", "head-top", 0.9, { motion: "float" }), fx: fx("sparkles", "around-head", 0.6, { colors: ["#fff6d6", "#ffffff"] }) })],
  }),
  mk(C, "Laser Eyes", "Raise your brows and laser beams shoot from your eyes", ["moods", "lasers", "brows"], {
    skin: skin(0.2, 0.15, 0.1),
    reactions: [react("brows-up", { fx: fx("lasers", "eyes", 0.9, { size: 1.5, colors: ["#ff2b4f", "#ffd1d9"] }) })],
  }),
  mk(C, "Sweet Pea", "A little daisy, and a whole flower crown when you smile", ["moods", "flowers", "smile"], {
    skin: skin(0.3, 0.2, 0.25),
    stickers: [stk("daisy", "head-top", 0.35, { off: [1.2, 0.2] })],
    reactions: [react("smile", { sticker: stk("flower-crown", "head-top", 1.1) })],
  }),
  mk(C, "Party Face", "Any big expression brings a party hat and confetti", ["moods", "party", "confetti"], {
    skin: skin(0.25, 0.2, 0.2),
    reactions: (["smile", "mouth-open", "wink", "brows-up", "kiss"] as const).map((m) => react(m, { sticker: PARTY_HAT, fx: CONFETTI })),
  }),
];
