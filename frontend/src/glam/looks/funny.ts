/** Funny (12): bug eyes, bobbleheads and jelly. Shape strengths scale with the Amount. */
import type { GlamLook } from "../types";
import { blush, eyes, fx, iris, lips, mk, paint, shape, skin, stk } from "./kit";

const C = "funny" as const;

export const FUNNY_LOOKS: GlamLook[] = [
  mk(C, "Bug Eyes", "Huge, startled eyes", ["funny", "eyes", "bug"], { shape: shape({ eyes: 1 }), eyes: eyes(0.6, 0.2) }),
  mk(C, "Tiny Face", "A very small face on a very big head", ["funny", "small", "head"], { shape: shape({ head: -0.6 }) }),
  mk(C, "Bobblehead", "A huge head that wobbles in motion", ["funny", "bobble", "head"], { shape: shape({ head: 0.8, wobble: 0.3 }) }),
  mk(C, "Long Face", "A stretched chin and a tall forehead", ["funny", "long", "chin"], { shape: shape({ chin: 0.7, forehead: 0.4, faceSlim: 0.2 }) }),
  mk(C, "Wide Face", "A wide, round face", ["funny", "wide", "round"], { shape: shape({ faceSlim: -0.7, cheeks: 0.4 }) }),
  mk(C, "Mega Smile", "An enormous grin", ["funny", "smile", "grin"], {
    shape: shape({ smile: 1, lips: 0.3 }),
    makeup: { lips: lips("#e0566e", "gloss", 0.5) },
  }),
  mk(C, "Fish Lips", "Big pouty fish lips and sucked-in cheeks", ["funny", "lips", "fish"], {
    shape: shape({ lips: 0.7, cheeks: -0.5 }),
    makeup: { lips: lips("#f06a86", "gloss", 0.6) },
  }),
  mk(C, "Alien", "Big black eyes, a tall forehead and green skin paint", ["funny", "alien", "green"], {
    shape: shape({ forehead: 0.6, eyes: 0.3 }),
    eyes: eyes(0, 0, iris("#0a0a14", "solid", 1)),
    paint: [paint("alien-green", ["#7cff6b"], "matte", 0.55)],
    fx: [fx("stars", "screen", 0.25, { size: 0.7, colors: ["#b9ffb0"] })],
  }),
  mk(C, "Squish", "A flattened face with a heavy jaw", ["funny", "squish", "jaw"], { shape: shape({ faceSlim: -0.6, jaw: 0.5, head: -0.3 }) }),
  mk(C, "Mirror Twin", "The left half of your face, twice", ["funny", "mirror", "symmetry"], { shape: shape({ mirror: "left" }) }),
  mk(C, "Jelly", "A wobbly face that jiggles in motion", ["funny", "jelly", "wobble"], { skin: skin(0.2, 0.1, 0.3), shape: shape({ wobble: 0.8, cheeks: 0.2 }) }),
  mk(C, "Big Nose", "A giant clown nose", ["funny", "nose", "clown"], {
    shape: shape({ nose: 0.9 }),
    makeup: { blush: blush("#ff5a5f", "nose", 0.6) },
    stickers: [stk("pink-nose", "nose", 0.9, { colors: ["#e53935"] })],
  }),
];
