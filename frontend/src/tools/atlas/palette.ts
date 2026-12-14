import { FORGE_DARK, type Palette, type RGB, mix, parseColor } from "@/atlas/color";
import type { LightLevel } from "@/atlas/renderer";

/** Reads one CSS token as a colour (the Forge fallback when it can't be parsed). */
function token(style: CSSStyleDeclaration, name: string, fallback: RGB): RGB {
  return parseColor(style.getPropertyValue(name)) ?? fallback;
}

/**
 * The renderer's palette from the app's tokens: node colours are identity
 * (steel files, ice notes, phosphor projects, aurora pipelines), the lights
 * that mean something (Ember, Signal) come from the light tokens.
 */
export function readPalette(el: HTMLElement): Palette {
  const style = getComputedStyle(el);
  const theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
  const d = FORGE_DARK;
  const subtle = token(style, "--fg-subtle", d.kinds[2]!);
  const fg = token(style, "--fg", d.kinds[3]!);
  const bg = token(style, "--bg-inset", d.background);
  return {
    kinds: [
      token(style, "--light-you", d.kinds[0]!),
      token(style, "--light-ok", d.kinds[1]!),
      subtle,
      fg,
      token(style, "--light-ai", d.kinds[4]!),
      mix(subtle, bg, 0.35),
    ],
    ember: token(style, "--light-ember", d.ember),
    signal: token(style, "--light-signal", d.signal),
    background: bg,
    edge: subtle,
    additive: theme === "dark",
  };
}

/** Settings → Desktop's Light level, as the renderer's level. */
export function readLightLevel(): LightLevel {
  const v = document.documentElement.dataset.light;
  return v === "off" || v === "calm" ? v : "lively";
}

/** Reduced motion keeps the light and stops the movement. */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
