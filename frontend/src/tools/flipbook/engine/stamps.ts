/** Stand-in stamps (F1 ships the 32 real ones): a few hand-drawn pixel shapes, indexes 0/1. */
import type { DecodeStamp, EncodeStamp, StampDef } from "@/flipbook/api";
import type { InkBitmap } from "@/flipbook/types";

function fromRows(id: string, name: string, rows: readonly string[]): StampDef {
  const h = rows.length;
  const w = rows[0]?.length ?? 0;
  const data = new Uint8Array(w * h);
  rows.forEach((r, y) => {
    for (let x = 0; x < w; x++) data[y * w + x] = r[x] === "#" ? 1 : 0;
  });
  return { id, name, bmp: { w, h, data } };
}

export const BUILTIN_STAMPS: readonly StampDef[] = [
  fromRows("star", "Star", ["....#....", "....#....", "...###...", "#########", ".#######.", "..#####..", "..##.##..", ".##...##.", ".#.....#."]),
  fromRows("heart", "Heart", [".##...##.", "####.####", "#########", "#########", ".#######.", "..#####..", "...###...", "....#...."]),
  fromRows("arrow", "Arrow", ["....#....", "....##...", "#######..", "#######.#", "#######..", "....##...", "....#...."]),
  fromRows("spark", "Sparkle", ["...#...", "...#...", "..###..", "#######", "..###..", "...#...", "...#..."]),
  fromRows("drop", "Drop", ["...#...", "..###..", "..###..", ".#####.", "#######", "#######", ".#####."]),
  fromRows("note", "Music note", ["...####", "...#..#", "...#...", "...#...", ".###...", "####...", ".##...."]),
  fromRows("puff", "Puff", ["..###....", ".#####.##", "#########", "#########", ".#######."]),
  fromRows("bubble", "Speech bubble", [".#######.", "#########", "#########", "#########", ".#######.", "...###...", "..##.....", ".#......."]),
];

/** base64 of the raw bytes (F1's version is RLE; the real one replaces this). */
export const encodeStamp: EncodeStamp = (bmp) => {
  let s = "";
  for (const b of bmp.data) s += String.fromCharCode(b);
  return btoa(s);
};

export const decodeStamp: DecodeStamp = (s, w, h): InkBitmap => {
  const raw = atob(s);
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length && i < raw.length; i++) data[i] = raw.charCodeAt(i);
  return { w, h, data };
};
