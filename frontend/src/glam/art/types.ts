/**
 * The art registry contract (SPEC §5.5), FROZEN since Wave 0. Every sticker, face-paint design and frame is
 * drawn by our own code (no third-party art, no emoji fonts). Items draw with Canvas 2D (Path2D, gradients,
 * procedural patterns) into an OffscreenCanvas; the passes rasterise them into atlases at first use.
 */

/** A 2D context the art draws into (OffscreenCanvas in workers and the page). */
export type ArtContext = OffscreenCanvasRenderingContext2D;

export interface ArtItem {
  /** [a-z0-9-]{1,32}, unique within its kind. */
  id: string;
  /** Shown in Tweak's pickers. */
  label: string;
  /** How many recolour slots `draw` reads (0..3); `defaults` has that many colours. */
  slots: number;
  /** The colours used when a look gives none ("#rrggbb"). */
  defaults: string[];
  /** Picker grouping. */
  group: string;
}

/**
 * A sticker, drawn centred in a size × size square. Its natural size is the square's width at scale 1 = one face
 * width. `anchorY` is where on the art (0 top .. 1 bottom) sits on the anchor point (ears and hats sit on their
 * bottom edge: 0.9).
 */
export interface StickerArt extends ArtItem {
  anchorY: number;
  draw(ctx: ArtContext, size: number, colors: readonly string[], seed: number): void;
}

/**
 * A face-paint design, drawn in canonical face UV space on a size × size square (u right, v DOWN on the canvas:
 * canvas y = (1 − v) × size, so it lines up with glam/face/mesh.ts CANONICAL_UVS). Use glam/face/regions.ts
 * helpers to place shapes on cheeks, nose, brow…
 */
export interface PaintArt extends ArtItem {
  draw(ctx: ArtContext, size: number, colors: readonly string[], seed: number): void;
}

/** A frame, drawn over the whole w × h output (transparent where the photo shows). */
export interface FrameArt extends ArtItem {
  draw(ctx: ArtContext, w: number, h: number, colors: readonly string[], text: string): void;
  /** Fraction of the short side the frame covers at each edge (top, right, bottom, left), for layout. */
  inset: [number, number, number, number];
}

/** A particle shape: a GLSL SDF body `float sdf_<id>(vec2 p)` (p in −1..1, < 0 inside), or an atlas sprite. */
export interface ParticleShape {
  id: string;
  label: string;
  /** GLSL function source defining `float sdf_<id with - as _>(vec2 p)`; "" for sprites. */
  glsl: string;
  /** For sprites: draws centred in size × size. */
  draw?(ctx: ArtContext, size: number, colors: readonly string[], seed: number): void;
}
