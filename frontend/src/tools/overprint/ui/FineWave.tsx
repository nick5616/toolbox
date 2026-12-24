/**
 * A block's sound, drawn a column at a time: its height is the recording, its
 * colour how loud it will really come out there, its texture what it is (voice,
 * drums, bass, music). Zoomed in far enough to cut by eye it reads the peaks;
 * further out, the song's energy.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { OverprintService } from "@/lib/api";
import type { PressLaneKind } from "@/blocks/looks/press";
import { coverPicture } from "@/lib/covers";
import { barMs, energyAt, ownBarAt, trackIndex, type Block } from "../model";
import { useOverprint } from "../session";
import { ramp, stepOf } from "./loud";
import s from "./Bed.module.css";

export interface Peaks {
  rate: number;
  data: Uint8Array;
}

const kept = new Map<string, Promise<Peaks>>();

export function peaks(path: string): Promise<Peaks> {
  let p = kept.get(path);
  if (!p) {
    p = OverprintService.Wave(path).then((w) => ({ rate: w.rate, data: Uint8Array.from(atob(w.peaks), (c) => c.charCodeAt(0)) }));
    p.catch(() => kept.delete(path));
    kept.set(path, p);
  }
  return p;
}

/** A canvas can only be so wide: a long block is drawn in tiles, and only where it can be seen. */
const TILE = 1200;

export interface WaveProps {
  b: Block;
  f: number;
  px: number;
  ink: string;
  kind: PressLaneKind;
  /** The gain at a print bar. A new function means the colours changed. */
  gain(bar: number): number;
  /** The bar its start is heard at. */
  home: number;
  /** The album cover the wave is cut out of ("" = ink), and which lane of its song this is. */
  cover: string;
  nth: number;
}

/** A cover is as tall as four lanes, and repeats along the print, so a song's clips are windows on one picture. */
export const LANE = 46;
export const PICTURE = 4 * LANE;

export function FineWave({ b, f, px, ink, kind, gain, home, cover, nth }: WaveProps) {
  const doc = useOverprint((x) => x.history.present);
  const place = useMemo(() => trackIndex(doc).get(b.source), [doc, b.source]);
  const study = useOverprint((x) => x.studies.get(b.source));
  const [wave, setWave] = useState<Peaks | null>(null);
  const fine = px >= 24;
  const path = place?.track.path ?? "";
  useEffect(() => {
    let on = true;
    if (path && fine) peaks(path).then((w) => on && setWave(w), () => undefined);
    return () => void (on = false);
  }, [path, fine]);
  const [picture, setPicture] = useState<ImageBitmap | null>(null);
  useEffect(() => {
    let on = true;
    setPicture(null);
    if (cover) void coverPicture(cover).then((p) => on && setPicture(p));
    return () => void (on = false);
  }, [cover]);
  const width = b.bars * px;
  const length = study?.bars ?? 0;
  /** How tall (0..1) each of `n` columns from x is. */
  const tall = useMemo(() => {
    if (fine && wave && place) {
      const at = (x: number) => Math.round(((barMs(place.group.grid, ownBarAt(b, b.bar + x / px, f, length)) + place.track.offsetMs) / 1000) * wave.rate);
      return (x: number, step: number) => {
        const from = at(x);
        const to = at(x + step);
        let v = 0;
        // a loop's seam reads backwards: one point is enough there
        for (let k = from, end = to > from && to - from < 4000 ? to : from + 1; k < end; k++) v = Math.max(v, wave.data[k] ?? 0);
        return (v / 255) ** 0.7;
      };
    }
    // no listening yet: a band of ink still says where and how loud
    return (x: number) => (study ? 0.12 + 0.88 * energyAt(study, ownBarAt(b, b.bar + x / px, f, length)) ** 2 : 0.5);
  }, [fine, wave, place, study, b, f, px, length]);
  return (
    <span className={s.fine} aria-hidden>
      {Array.from({ length: Math.ceil(width / TILE) }, (_, i) => (
        <Tile key={i} left={i * TILE} width={Math.max(1, Math.min(TILE, width - i * TILE))} tall={tall} gain={(x) => gain(home + x / px)} stamp={gain} ink={ink} kind={kind} picture={picture} across={b.bar * px + i * TILE} down={(nth % 4) * LANE} />
      ))}
    </span>
  );
}

/** One watcher for every tile: hundreds of their own would each cost. */
const watched = new Map<Element, (seen: boolean) => void>();
let watcher: IntersectionObserver | null = null;
function watchFor(el: Element, tell: (seen: boolean) => void): () => void {
  watcher ??= new IntersectionObserver((list) => list.forEach((e) => watched.get(e.target)?.(e.isIntersecting)), { rootMargin: "200px" });
  watched.set(el, tell);
  watcher.observe(el);
  return () => {
    watched.delete(el);
    watcher!.unobserve(el);
  };
}

function Tile({ left, width, tall, gain, stamp, ink, kind, picture, across, down }: { left: number; width: number; tall(x: number, step: number): number; gain(x: number): number; stamp: unknown; ink: string; kind: PressLaneKind; picture: ImageBitmap | null; across: number; down: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => watchFor(ref.current!, setSeen), []);
  useEffect(() => {
    const c = ref.current;
    if (!seen || !c) return;
    const h = c.clientHeight || 36;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(width * dpr));
    const H = Math.round(h * dpr);
    c.width = W;
    c.height = H;
    const g = c.getContext("2d")!;
    const shades = ramp(ink);
    const hatch = Math.max(5, Math.round(6 * dpr));
    for (let x = 0; x < W; x++) {
      const css = x / dpr;
      const k = stepOf(gain(left + css + 0.01));
      if (!k) {
        // silent: hatched, and nothing else is
        g.fillStyle = "rgba(34,30,42,0.34)";
        for (let y = hatch - (x % hatch) - 1; y < H; y += hatch) g.fillRect(x, y, 1, 2);
        continue;
      }
      g.fillStyle = shades[k]!;
      g.globalAlpha = 0.2;
      g.fillRect(x, 0, 1, H);
      g.globalAlpha = 1;
      // drums stand as separate ticks
      if (kind === "drums" && x % 3 === 2) continue;
      const v = Math.max(1, tall(left + css, 1 / dpr) * 0.94 * H);
      // bass sits on the floor; everything else rides the middle
      g.fillRect(x, kind === "bass" ? H - v * 0.9 : (H - v) / 2, 1, kind === "bass" ? v * 0.9 : v);
    }
    // music is pinstriped, a voice has a spine
    if (kind === "music") for (let y = 2; y < H; y += Math.max(3, Math.round(4 * dpr))) g.clearRect(0, y, W, 1);
    if (kind === "vocals") g.clearRect(0, Math.floor(H / 2), W, Math.max(1, Math.round(dpr)));
    // the ink becomes the cover: strongest where it is loud, plain ink again where it fades
    if (picture) {
      g.globalCompositeOperation = "source-atop";
      const side = PICTURE * dpr;
      const start = -((across % PICTURE) + PICTURE) % PICTURE;
      const top = shades.length - 1;
      for (let x = 0; x < W; ) {
        const k = stepOf(gain(left + x / dpr + 0.01));
        let to = x + 1;
        while (to < W && stepOf(gain(left + to / dpr + 0.01)) === k) to++;
        if (k) {
          g.save();
          g.beginPath();
          g.rect(x, 0, to - x, H);
          g.clip();
          g.globalAlpha = 0.88 * Math.min(1, 0.25 + (0.75 * k) / top);
          for (let at = start * dpr; at < to; at += side) if (at + side > x) g.drawImage(picture, at, -down * dpr, side, side);
          g.restore();
        }
        x = to;
      }
      g.globalCompositeOperation = "source-over";
    }
    // `stamp` and `tall` stand for everything the two functions depend on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, width, left, tall, stamp, ink, kind, picture, across, down]);
  return <canvas ref={ref} style={{ left, width }} />;
}
