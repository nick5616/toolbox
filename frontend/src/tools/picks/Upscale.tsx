/**
 * Upscale picks (docs/specs/picks-free.md §8): opens the Upscaler inside
 * Picks with the chosen pictures. Stub: WP-C implements.
 */
export interface UpscalePicksProps {
  /** The pictures to upscale (item indexes, in the order they go). */
  items: number[];
  /** Launcher look: a row in a panel or a small button in a strip. */
  variant?: "row" | "icon";
  /** The launcher's text ("Upscale 12 picks"). */
  title?: string;
}

export function UpscalePicks(_props: UpscalePicksProps) {
  return null;
}
