/** Fantasy (12): fairies, mermaids and galaxies. No skin-tone change; colour goes on paint, eyes and hair. */
import type { GlamLook } from "../types";
import { blush, eyes, fx, grade, hair, iris, lips, mk, paint, react, shadow, skin, stk } from "./kit";

const C = "fantasy" as const;

export const FANTASY_LOOKS: GlamLook[] = [
  mk(C, "Fairy", "Gold freckles, glittering air and wings behind you", ["fairy", "wings", "gold"], {
    skin: skin(0.35, 0.25, 0.45),
    paint: [paint("freckles-gold", ["#ffd54f"], "glitter", 0.85, 8)],
    makeup: { highlight: { amount: 0.6, color: "#fff3b0" }, shadow: shadow(["#ffe9a8"], "wash", 0.4, 0.8) },
    stickers: [stk("wings-fairy", "shoulders", 2.4, { colors: ["#d9f2ff", "#ffd1f0"], behind: true, motion: "pulse" })],
    fx: [fx("sparkles", "around-head", 0.7, { colors: ["#fff3b0", "#ffffff"] })],
  }),
  mk(C, "Mermaid", "Scales on the cheeks, teal hair and rising bubbles", ["mermaid", "teal", "scales"], {
    skin: skin(0.3, 0.2, 0.3),
    hair: hair("#26c6da", "ombre", 0.8, 0.5, "#7e57c2"),
    paint: [paint("mermaid-scales", ["#7ff0e0", "#b9a6ff"], "shimmer", 0.6, 2)],
    makeup: { shadow: shadow(["#7ff0e0", "#b9a6ff"], "halo", 0.5, 0.8) },
    fx: [fx("bubbles", "around-head", 0.6, { colors: ["#c9fbff", "#e6d9ff"] })],
  }),
  mk(C, "Galaxy Skin", "A swirl of stars on the cheeks and starry irises", ["galaxy", "stars", "space"], {
    skin: skin(0.3, 0.2, 0.2),
    paint: [paint("galaxy-cheeks", ["#5b3df5", "#ff6ec7", "#40c4ff"], "glitter", 0.8, 6)],
    eyes: eyes(0.6, 0.1, iris("#b388ff", "star", 0.9, "#40c4ff")),
    fx: [fx("stars", "around-head", 0.5, { colors: ["#ffffff", "#b388ff"] })],
  }),
  mk(C, "Unicorn", "A pearly horn, rainbow hair and sparkle", ["unicorn", "rainbow", "horn"], {
    skin: skin(0.35, 0.25, 0.35),
    hair: hair("#ff7eb6", "rainbow", 0.8, 0.5, "#7bdff2"),
    stickers: [stk("unicorn-horn", "head-top", 0.9, { colors: ["#ffe9a8", "#ffd1f0"], motion: "float" })],
    fx: [fx("sparkles", "around-head", 0.6, { colors: ["#ffffff", "#ffd1f0", "#c9f2ff"] })],
  }),
  mk(C, "Moon Child", "A crescent on the brow, silver freckles and stars", ["moon", "silver", "night"], {
    skin: skin(0.3, 0.2, 0.3),
    paint: [paint("moon-brow", ["#e0e0f0"], "shimmer", 0.85), paint("freckles", ["#d0d8e8"], "shimmer", 0.8, 12)],
    makeup: { highlight: { amount: 0.5, color: "#e6ecff" } },
    fx: [fx("stars", "around-head", 0.4, { size: 0.8, colors: ["#e6ecff"] })],
  }),
  mk(C, "Ice Queen", "Frost lace, ice-blue eyes and soft snow", ["ice", "frost", "snow"], {
    skin: skin(0.4, 0.3, 0.3),
    paint: [paint("frost-lace", ["#dff6ff"], "shimmer", 0.75)],
    eyes: eyes(0.6, 0.1, iris("#b3ecff", "glow", 0.9)),
    makeup: { lips: lips("#c9d8f5", "satin", 0.5), shadow: shadow(["#cfeaff"], "wash", 0.5, 0.7) },
    color: grade("arctic", 0.2),
    fx: [fx("snow", "screen", 0.55, { colors: ["#ffffff"] })],
  }),
  mk(C, "Fire Spirit", "Amber glowing eyes and drifting embers", ["fire", "ember", "amber"], {
    skin: skin(0.3, 0.2, 0.25),
    eyes: eyes(0.4, 0.1, iris("#ff9100", "glow", 0.9, "#ffd54f")),
    makeup: { shadow: shadow(["#ff6d00", "#ffb300"], "smoky", 0.55, 0.5), lips: lips("#e65100", "satin", 0.55) },
    color: grade("desert-heat", 0.2),
    fx: [fx("embers", "around-head", 0.8, { colors: ["#ff9100", "#ffd54f"] })],
  }),
  mk(C, "Forest Nymph", "A leaf crown, climbing vines and butterflies", ["forest", "leaves", "nature"], {
    skin: skin(0.35, 0.25, 0.3),
    paint: [paint("leaf-vines", ["#6bbf59", "#2e7d32"], "matte", 0.7, 3)],
    makeup: { shadow: shadow(["#a5d6a7", "#6d4c41"], "wash", 0.5, 0.3), lips: lips("#a1584a", "satin", 0.5) },
    stickers: [stk("leaf-crown", "head-top", 1.1, { colors: ["#6bbf59", "#a5d6a7"] })],
    fx: [fx("butterflies", "around-head", 0.4), fx("leaves", "screen", 0.25, { colors: ["#a5d6a7"] })],
  }),
  mk(C, "Celestial", "Constellations on the skin and a galaxy in the eyes", ["celestial", "constellation", "stars"], {
    skin: skin(0.3, 0.2, 0.3),
    paint: [paint("constellation", ["#ffe9a8", "#ffffff"], "shimmer", 0.85, 5)],
    eyes: eyes(0.6, 0.1, iris("#3f2b96", "galaxy", 0.9, "#ff6ec7")),
    fx: [fx("stars", "around-head", 0.5, { colors: ["#ffe9a8", "#ffffff"] })],
  }),
  mk(C, "Vampire", "Blood-red irises, a dark lip and a cold mist", ["vampire", "dark", "red"], {
    eyes: eyes(0.3, 0.2, iris("#d50000", "tint", 0.85)),
    makeup: { lips: lips("#3b0a14", "matte", 0.85), liner: { color: "#120608", style: "cat", amount: 0.6 } },
    stickers: [stk("bat", "around-head", 0.5, { motion: "float", off: [2.2, -0.5] })],
    fx: [fx("haze", "screen", 0.4, { colors: ["#b8c4e0"] })],
  }),
  mk(C, "Dragon", "Dragon scales, gold slit eyes and smoke when you open wide", ["dragon", "scales", "fire"], {
    skin: skin(0.25, 0.2, 0.2),
    paint: [paint("dragon-scales", ["#d84315", "#ffb300"], "shimmer", 0.7, 1)],
    eyes: eyes(0.3, 0.1, iris("#ffb300", "slit", 0.95, "#ff6d00")),
    makeup: { blush: blush("#ff7043", "lifted", 0.35) },
    reactions: [react("mouth-open", { fx: fx("embers", "mouth", 0.8, { colors: ["#ff9100", "#ffd54f"], speed: 1.4 }) })],
  }),
  mk(C, "Siren of the Deep", "A dark teal sea, glowing eyes and pale scales", ["siren", "ocean", "teal"], {
    skin: skin(0.3, 0.2, 0.2),
    eyes: eyes(0.4, 0.1, iris("#00e5ff", "glow", 0.9)),
    paint: [paint("mermaid-scales", ["#4dd0e1"], "shimmer", 0.4, 7)],
    makeup: { lips: lips("#1c5a63", "gloss", 0.6) },
    color: grade("moody-forest", 0.4),
    fx: [fx("bubbles", "screen", 0.4, { colors: ["#b2ebf2"] })],
  }),
];
