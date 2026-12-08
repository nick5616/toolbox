/**
 * Art & toon (10): procedural painting looks made from the Color Grader's ops (posterize, halftone, edge glow,
 * gradient map…). The recipes are inline, so a saved copy keeps them.
 */
import { look, op } from "@/grade/looks/build";
import type { OpSpec } from "@/grade/looks/build";
import type { GlamLook } from "../types";
import { frame, grade, gradeRecipe, mk, skin } from "./kit";

const C = "art" as const;

const recipe = (id: string, name: string, ops: OpSpec[], wild = 0.8) =>
  gradeRecipe(look({ id: `art-${id}`, name, tier: "mine", blurb: name, ops }).recipe, wild);

export const ART_LOOKS: GlamLook[] = [
  mk(C, "Comic", "Flat inks and printed dots, like a comic page", ["art", "comic", "halftone"], {
    skin: skin(0.2, 0.1, 0),
    color: recipe("comic", "Comic", [
      op("balance", { contrast: 1.25, saturation: 1.3 }),
      op("posterize", { levels: 5 }),
      op("halftone", { dots: 110, angle: 45, mode: "mono" }, { amount: 0.3 }),
      op("edgeglow", { color: "#ffffff", thickness: 1, strength: 0.5 }, { amount: 0.5 }),
    ]),
  }),
  mk(C, "Sketch", "Pencil on warm paper", ["art", "sketch", "pencil"], {
    color: recipe("sketch", "Sketch", [
      op("gradmap", { stops: "#2a2623@0,#8d867c@0.45,#f6f1e7@0.8,#ffffff@1", source: "luma", blend: "replace" }),
      op("sharpen", { gain: 1.2 }),
      op("grain", { size: 2, colored: 0 }, { amount: 0.5 }),
    ]),
  }),
  mk(C, "Watercolour", "Soft washes of colour that bleed together", ["art", "watercolor", "paint"], {
    skin: skin(0.5, 0.3, 0.2),
    color: recipe("watercolour", "Watercolour", [
      op("balance", { saturation: 0.9, contrast: 0.9, exposure: 0.1 }),
      op("posterize", { levels: 9 }, { amount: 0.6 }),
      op("glow", { threshold: 0.5, radius: 0.8, tint: "#fff6ee", gain: 0.6 }),
      op("grain", { size: 3, colored: 0.15 }, { amount: 0.5 }),
    ]),
  }),
  mk(C, "Pop Art", "Loud, flat colour on a dotted page", ["art", "pop", "bold"], {
    skin: skin(0.15, 0.1, 0),
    color: grade("pop-art", 0.6),
  }),
  mk(C, "Neon Outline", "A dark photo traced in glowing neon lines", ["art", "neon", "outline"], {
    color: recipe("neon-outline", "Neon Outline", [
      op("balance", { exposure: -1.2, contrast: 1.2, saturation: 0.6 }),
      op("edgeglow", { color: "#ff2bd6", thickness: 2, strength: 2 }),
      op("glow", { threshold: 0.4, radius: 0.5, tint: "#7bdff2", gain: 0.8 }, { amount: 0.6 }),
    ]),
  }),
  mk(C, "Pastel Crayon", "Waxy, chalky pastel colour", ["art", "crayon", "pastel"], {
    skin: skin(0.4, 0.3, 0.2),
    color: recipe("pastel-crayon", "Pastel Crayon", [
      op("balance", { saturation: 0.85, contrast: 0.9, exposure: 0.15 }),
      op("posterize", { levels: 7 }, { amount: 0.7 }),
      op("grain", { size: 2.5, colored: 0.35 }, { amount: 0.7 }),
      op("glow", { threshold: 0.6, radius: 0.5, tint: "#ffe9f3", gain: 0.5 }),
    ]),
  }),
  mk(C, "Pixel", "Chunky colours and a pixel-art border", ["art", "pixel", "retro"], {
    color: recipe("pixel", "Pixel", [
      op("posterize", { levels: 4 }),
      op("halftone", { dots: 70, angle: 0, mode: "color" }, { amount: 0.5 }),
      op("balance", { saturation: 1.2, contrast: 1.1 }),
    ]),
    frame: frame("pixel", ["#2b2b4a", "#7bdff2"]),
  }),
  mk(C, "Risograph", "Two fluorescent inks on cheap paper", ["art", "riso", "print"], {
    skin: skin(0.15, 0.1, 0),
    color: grade("riso-duotone", 0.6),
  }),
  mk(C, "Cel Shade", "Flat shading with a clean line", ["art", "toon", "cel"], {
    skin: skin(0.3, 0.2, 0),
    color: recipe("cel-shade", "Cel Shade", [
      op("balance", { saturation: 1.3, contrast: 1.15 }),
      op("posterize", { levels: 4 }),
      op("edgeglow", { color: "#ffffff", thickness: 1, strength: 0.6 }, { amount: 0.5 }),
    ]),
  }),
  mk(C, "Ink Wash", "Black ink brushed on rice paper", ["art", "ink", "mono"], {
    color: recipe("ink-wash", "Ink Wash", [
      op("gradmap", { stops: "#0b0b0e@0,#8c8f96@0.55,#f4f1ea@1", source: "luma", blend: "replace" }),
      op("posterize", { levels: 10 }, { amount: 0.5 }),
      op("grain", { size: 2.2, colored: 0 }, { amount: 0.5 }),
      op("vignette", { size: 0.5, softness: 0.8, roundness: 0.5 }, { amount: 0.4 }),
    ]),
  }),
];
