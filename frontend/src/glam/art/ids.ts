/**
 * The art ids (Wave 0, FROZEN list): W3 draws every one of them (a test fails on a missing or extra id), and
 * looks (W4) may reference only these. Adding an id later means adding its art in the same change.
 */

/** Stickers (≥ 60). */
export const STICKER_IDS = [
  // ears and heads
  "cat-ears", "bunny-ears", "bear-ears", "puppy-ears", "fox-ears", "deer-ears", "frog-hat", "chick", "panda-ears",
  // nose and mouth
  "pink-nose", "clown-nose", "puppy-nose", "bunny-nose", "puppy-tongue", "whiskers", "kiss-mark",
  // head wear
  "bow", "big-bow", "flower-crown", "leaf-crown", "daisy-crown", "halo", "devil-horns", "unicorn-horn", "crown", "tiara",
  "party-hat", "beanie", "santa-hat", "antlers",
  // hair clips
  "butterfly-clip", "star-clip", "heart-clip",
  // glasses
  "sunglasses-round", "sunglasses-cat", "sunglasses-shield", "sunglasses-aviator", "heart-glasses", "star-glasses", "nerd-glasses",
  // cheeks and face
  "blush-sticker", "freckle-hearts", "panda-patches",
  // shapes
  "heart", "heart-outline", "heart-sparkle", "star", "star-outline", "star-shooting", "sparkle-cluster",
  "cloud", "rainbow", "moon", "sun", "lightning", "exclamation", "question", "music-notes", "zzz",
  // speech bubbles
  "bubble-yay", "bubble-omg", "bubble-cute",
  // wings
  "wings-fairy", "wings-angel", "wings-bat",
  // things
  "snowflake", "pumpkin", "ghost", "bat", "cherries", "strawberry", "mushroom", "daisy", "sakura", "butterfly",
] as const;

/** Face-paint designs (≥ 30), drawn in canonical face UV. */
export const PAINT_IDS = [
  "freckles", "freckles-star", "freckles-heart", "freckles-gold", "glitter-tears", "rhinestones", "butterfly-mask",
  "mermaid-scales", "galaxy-cheeks", "constellation", "moon-brow", "tiger-stripes", "cat-face", "skeleton",
  "sugar-flowers", "pierrot-tear", "rainbow-cheeks", "holo-highlight", "frost-lace", "war-stripes", "dragon-scales",
  "leaf-vines", "petals", "nose-stars", "cheek-heart", "lightning-bolt", "sequins", "pearl-dots", "spiderweb",
  "pumpkin-cheeks", "snowflake-cheeks", "under-eye-hearts", "panda-eyes", "alien-green",
] as const;

/** Frames (≥ 12). */
export const FRAME_IDS = [
  "polaroid", "film-strip", "scrapbook", "heart-vignette", "y2k-window", "chrome-bubble", "trading-card",
  "magazine", "postcard", "date-stamp", "sticker-border", "knit", "pixel", "sparkle-border",
] as const;

/** Particle shapes (≥ 16) used by glamfx kinds. */
export const PARTICLE_IDS = [
  "dot", "sparkle4", "sparkle8", "heart", "star5", "petal", "snowflake", "confetti-rect", "confetti-curl", "bubble",
  "bokeh-disc", "bokeh-hex", "ember", "leaf", "butterfly", "glitter-flake", "note",
] as const;

export type StickerArtId = (typeof STICKER_IDS)[number];
export type PaintArtId = (typeof PAINT_IDS)[number];
export type FrameArtId = (typeof FRAME_IDS)[number];
export type ParticleId = (typeof PARTICLE_IDS)[number];
