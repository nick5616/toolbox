/** Every face-paint design (≥ 30; SPEC §5.5). Owned by W3. */
import type { PaintArt } from "../types";
import { freckles } from "./freckles";

export const PAINTS: readonly PaintArt[] = [freckles];

const byId = new Map(PAINTS.map((p) => [p.id, p]));
export function paintArt(id: string): PaintArt | undefined {
  return byId.get(id);
}
