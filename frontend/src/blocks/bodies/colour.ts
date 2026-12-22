/** Mineral pigments from deep to bright. Colour is brightness, nothing else. */
export type BodyTheme = "light" | "dark";

type RGB = [number, number, number];

const AT = [0, 0.14, 0.28, 0.42, 0.56, 0.75, 1];

/** Ink on paper. */
const LIGHT: RGB[] = [[42, 30, 84], [27, 66, 138], [12, 112, 110], [92, 122, 30], [186, 116, 12], [199, 62, 30], [190, 30, 98]];
/** Pigment on a dark ground. */
const DARK: RGB[] = [[128, 108, 224], [70, 140, 240], [40, 196, 180], [164, 196, 70], [244, 178, 52], [255, 112, 66], [255, 92, 164]];

export function pigment(brightness: number, theme: BodyTheme): RGB {
  const stops = theme === "dark" ? DARK : LIGHT;
  const v = Math.min(1, Math.max(0, brightness));
  let i = 1;
  while (i < AT.length - 1 && v > (AT[i] ?? 1)) i++;
  const a = AT[i - 1] ?? 0;
  const t = Math.min(1, Math.max(0, (v - a) / ((AT[i] ?? 1) - a)));
  const p = stops[i - 1] as RGB;
  const q = stops[i] as RGB;
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Drained of colour, for muted sounds. */
export function grey(c: RGB, theme: BodyTheme): RGB {
  const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  return mix([l, l, l], theme === "dark" ? [150, 150, 158] : [110, 108, 104], 0.6);
}

export function rgba(c: RGB, alpha = 1): string {
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${Math.round(alpha * 1000) / 1000})`;
}

export type { RGB };
