/** Every sticker (75; SPEC §5.5). One file per family; each item is listed here, in the order of `STICKER_IDS`. Owned by W3. */
import { PAIR_STICKERS } from "../kit";
import type { StickerArt } from "../types";
import { bearEars, bunnyEars, catEars, chick, deerEars, foxEars, frogHat, pandaEars, puppyEars } from "./ears";
import {
  blushSticker, bunnyNose, clownNose, freckleHearts, heartGlasses, kissMark, nerdGlasses, pandaPatches, pinkNose, puppyNose, puppyTongue,
  starGlasses, sunglassesAviator, sunglassesCat, sunglassesRound, sunglassesShield, whiskers,
} from "./face";
import {
  antlers, beanie, bigBow, bow, butterflyClip, crown, daisyCrown, devilHorns, flowerCrown, halo, heartClip, leafCrown, partyHat, santaHat,
  starClip, tiara, unicornHorn,
} from "./headwear";
import {
  bubbleCute, bubbleOmg, bubbleYay, cloudSticker, exclamation, heartOutline, heartSparkle, heartSticker, lightning, moon, musicNotes,
  question, rainbow, sparkleCluster, starOutline, starShooting, starSticker, sun, zzz,
} from "./shapes";
import {
  batSticker, butterfly, cherries, daisy, ghost, mushroom, pumpkin, sakura, snowflake, strawberry, wingsAngel, wingsBat, wingsFairy,
} from "./things";

export const STICKERS: readonly StickerArt[] = [
  catEars, bunnyEars, bearEars, puppyEars, foxEars, deerEars, frogHat, chick, pandaEars,
  pinkNose, clownNose, puppyNose, bunnyNose, puppyTongue, whiskers, kissMark,
  bow, bigBow, flowerCrown, leafCrown, daisyCrown, halo, devilHorns, unicornHorn, crown, tiara,
  partyHat, beanie, santaHat, antlers,
  butterflyClip, starClip, heartClip,
  sunglassesRound, sunglassesCat, sunglassesShield, sunglassesAviator, heartGlasses, starGlasses, nerdGlasses,
  blushSticker, freckleHearts, pandaPatches,
  heartSticker, heartOutline, heartSparkle, starSticker, starOutline, starShooting, sparkleCluster,
  cloudSticker, rainbow, moon, sun, lightning, exclamation, question, musicNotes, zzz,
  bubbleYay, bubbleOmg, bubbleCute,
  wingsFairy, wingsAngel, wingsBat,
  snowflake, pumpkin, ghost, batSticker, cherries, strawberry, mushroom, daisy, sakura, butterfly,
];

const byId = new Map(STICKERS.map((s) => [s.id, s]));
export function stickerArt(id: string): StickerArt | undefined {
  return byId.get(id);
}

/**
 * Stickers drawn as a whole pair (glasses, whiskers, freckle hearts, panda patches): on a paired anchor ("eyes",
 * "cheeks", "ears") they are placed once, at the pair's centre, instead of being doubled.
 */
export function isPairArt(id: string): boolean {
  return PAIR_STICKERS.has(id);
}
