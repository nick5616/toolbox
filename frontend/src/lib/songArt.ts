/** A song's colour from its album art: vivid enough to read as a colour, and apart from the songs beside it. */
import { ArrangeService } from "@/lib/api";
import { toHex, toLab, type Lab } from "@/lib/oklab";

/** The telling colours of each song's art, strongest first; [] without art. */
export async function songArt(songs: string[][]): Promise<string[][]> {
  if (!songs.length) return [];
  try {
    return ((await ArrangeService.SongArt(songs)) ?? []).map((x) => x ?? []);
  } catch {
    return songs.map(() => []);
  }
}

/** Bright and strong enough to be a song's colour on paper and in the dark; its hue is the art's. */
function readable(hex: string): Lab {
  const [L, a, b] = toLab(hex);
  const c = Math.hypot(a, b) || 1e-6;
  const k = Math.max(0.11, c) / c;
  // yellows only look yellow when they are light
  const h = Math.atan2(b, a);
  const top = h > 1.2 && h < 2.1 ? 0.82 : 0.72;
  return [Math.max(0.54, Math.min(top, L)), a * k, b * k];
}

const apart = (x: Lab, y: Lab) => Math.hypot(1.2 * (x[0] - y[0]), x[1] - y[1], x[2] - y[2]);
/** Closer than this, two songs look the same on the bed. */
const ALIKE = 0.11;

/** The art colour to give a song beside others already coloured; "" without art. */
export function pickArt(colors: readonly string[], taken: readonly string[]): string {
  if (!colors.length) return "";
  const others = taken.map(toLab);
  const room = (x: Lab) => Math.min(1, ...others.map((o) => apart(x, o)));
  const own = colors.map(readable);
  const first = own.find((x) => room(x) >= ALIKE);
  if (first) return toHex(first);
  // Its colours are all taken (two songs of one album): the same hue, lighter, darker or turned a little.
  let best = own[0]!;
  for (const [L, a, b] of own)
    for (const dl of [-0.14, 0, 0.14])
      for (const turn of [0, 0.35, -0.35]) {
        const x: Lab = [Math.max(0.42, Math.min(0.86, L + dl)), a * Math.cos(turn) - b * Math.sin(turn), a * Math.sin(turn) + b * Math.cos(turn)];
        if (room(x) > room(best) + 0.01) best = x;
      }
  return toHex(best);
}
