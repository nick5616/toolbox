/** Every face-paint design (34; SPEC §5.5), in the order of `PAINT_IDS`. Owned by W3. */
import type { PaintArt } from "../types";
import {
  alienGreen, catFace, dragonScales, frostLace, galaxyCheeks, leafVines, lightningBolt, mermaidScales, pandaEyes, petals, pumpkinCheeks,
  rainbowCheeks, skeleton, snowflakeCheeks, spiderweb, sugarFlowers, tigerStripes, warStripes,
} from "./character";
import {
  butterflyMask, cheekHeart, constellation, freckles, frecklesGold, frecklesHeart, frecklesStar, glitterTears, holoHighlight, moonBrow,
  noseStars, pearlDots, pierrotTear, rhinestones, sequins, underEyeHearts,
} from "./sparkly";

export const PAINTS: readonly PaintArt[] = [
  freckles, frecklesStar, frecklesHeart, frecklesGold, glitterTears, rhinestones, butterflyMask,
  mermaidScales, galaxyCheeks, constellation, moonBrow, tigerStripes, catFace, skeleton,
  sugarFlowers, pierrotTear, rainbowCheeks, holoHighlight, frostLace, warStripes, dragonScales,
  leafVines, petals, noseStars, cheekHeart, lightningBolt, sequins, pearlDots, spiderweb,
  pumpkinCheeks, snowflakeCheeks, underEyeHearts, pandaEyes, alienGreen,
];

const byId = new Map(PAINTS.map((p) => [p.id, p]));
export function paintArt(id: string): PaintArt | undefined {
  return byId.get(id);
}
