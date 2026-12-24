/** The covers behind the mixer's columns: painted into the water's still backdrop, so they cost nothing a frame. */
import { useEffect, useRef } from "react";
import { coverPicture, loadCovers, useCovers } from "@/lib/covers";

/** Stream id -> its song's cover. */
export const sleeves = new Map<string, ImageBitmap>();

/** Keeps `sleeves` to the songs standing in the mixer; `changed` repaints. */
export function useSleeves(songs: ReadonlyArray<{ id: string; files: string[] }>, changed: () => void): void {
  const by = useCovers((c) => c.by);
  const want = songs.map((x) => `${x.id}\n${x.files.map((f) => by[f]).find(Boolean) ?? ""}`).join("\n\n");
  const files = songs.map((x) => x.files.join("\n")).join("\n\n");
  const now = useRef(want);
  now.current = want;
  useEffect(() => void loadCovers(files.split("\n\n").map((x) => x.split("\n").filter(Boolean))), [files]);
  useEffect(() => {
    const list = want.split("\n\n").map((x) => x.split("\n") as [string, string]);
    for (const id of [...sleeves.keys()]) if (!list.some(([at, url]) => at === id && url)) sleeves.delete(id);
    changed();
    for (const [id, url] of list) {
      if (!url) continue;
      void coverPicture(url).then((picture) => {
        // the song may have left, or changed, while it was read
        if (!picture || sleeves.get(id) === picture || !now.current.includes(`${id}\n${url}`)) return;
        sleeves.set(id, picture);
        changed();
      });
    }
  }, [want, changed]);
  useEffect(() => () => sleeves.clear(), []);
}

export interface Sleeve {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Where the song's creature ends and its name begins, from the column's top. */
  name: number;
  picture: ImageBitmap;
}

const blurs = new WeakMap<ImageBitmap, HTMLCanvasElement>();
/** The picture out of focus: a few pixels, stretched smoothly. */
function blurred(picture: ImageBitmap): HTMLCanvasElement {
  let c = blurs.get(picture);
  if (c) return c;
  const small = document.createElement("canvas");
  small.width = small.height = 8;
  small.getContext("2d")!.drawImage(picture, 0, 0, 8, 8);
  c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(small, 0, 0, 64, 64);
  blurs.set(picture, c);
  return c;
}

let scratch: HTMLCanvasElement | null = null;

/** Draws a picture filling a box, cropped from its middle. */
function fill(g: CanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, x: number, y: number, w: number, h: number): void {
  const k = Math.max(w / img.width, h / img.height);
  g.drawImage(img, (img.width - w / k) / 2, (img.height - h / k) / 2, w / k, h / k, x, y, w, h);
}

/**
 * One column's backdrop: the cover sharp at the top, melting into itself out of
 * focus, and darkened where words stand on it (the name's band holds 7:1 even
 * over white; the bottom more).
 */
export function paintSleeve(g: CanvasRenderingContext2D, s: Sleeve, dpr: number): void {
  const { x, y, w, h } = s;
  if (w < 2 || h < 2) return;
  const top = Math.min(h * 0.7, w * 1.5);
  // one scratch canvas for every column (setting its size wipes it): a scroll repaints them all
  scratch ??= document.createElement("canvas");
  const sharp = scratch;
  sharp.width = Math.max(1, Math.round(w * dpr));
  sharp.height = Math.max(1, Math.round(top * dpr));
  const t = sharp.getContext("2d")!;
  t.imageSmoothingQuality = "high";
  fill(t, s.picture, 0, 0, sharp.width, sharp.height);
  t.globalCompositeOperation = "destination-in";
  const melt = t.createLinearGradient(0, 0, 0, sharp.height);
  melt.addColorStop(0.45, "#000");
  melt.addColorStop(1, "rgba(0,0,0,0)");
  t.fillStyle = melt;
  t.fillRect(0, 0, sharp.width, sharp.height);

  g.save();
  g.beginPath();
  g.roundRect(x, y, w, h, 18);
  g.clip();
  fill(g, blurred(s.picture), x, y, w, h);
  g.drawImage(sharp, x, y, w, top);
  const dark = g.createLinearGradient(0, y, 0, y + h);
  const at = (px: number, alpha: number) => dark.addColorStop(Math.max(0, Math.min(1, px / h)), `rgba(6,5,13,${alpha})`);
  at(0, 0.12);
  at(s.name - 14, 0.3);
  at(s.name, 0.76);
  at(s.name + 32, 0.76);
  at(s.name + 60, 0.42);
  at(h * 0.62, 0.64);
  at(h - 90, 0.86);
  at(h, 0.92);
  g.fillStyle = dark;
  g.fillRect(x, y, w, h);
  // the creature's own light needs something dark to shine on
  const cy = y + s.name / 2;
  const R = Math.max(24, s.name * 0.62);
  const hush = g.createRadialGradient(x + w / 2, cy, 0, x + w / 2, cy, R);
  hush.addColorStop(0, "rgba(6,5,13,0.66)");
  hush.addColorStop(0.55, "rgba(6,5,13,0.42)");
  hush.addColorStop(1, "rgba(6,5,13,0)");
  g.fillStyle = hush;
  g.fillRect(x + w / 2 - R, cy - R, R * 2, R * 2);
  g.restore();
}
