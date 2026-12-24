/** The recording itself inside a block, once the bed is zoomed in far enough to cut by eye. */
import { useEffect, useMemo, useRef, useState } from "react";
import { OverprintService } from "@/lib/api";
import { barMs, ownBarAt, trackIndex, type Block } from "../model";
import { useOverprint } from "../session";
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

export function FineWave({ b, f, px, ink }: { b: Block; f: number; px: number; ink: string }) {
  const doc = useOverprint((x) => x.history.present);
  const place = useMemo(() => trackIndex(doc).get(b.source), [doc, b.source]);
  const length = useOverprint((x) => x.studies.get(b.source)?.bars ?? 0);
  const [wave, setWave] = useState<Peaks | null>(null);
  const path = place?.track.path ?? "";
  useEffect(() => {
    let on = true;
    if (path) peaks(path).then((w) => on && setWave(w), () => undefined);
    return () => void (on = false);
  }, [path]);
  if (!wave || !place) return null;
  const width = b.bars * px;
  const at = (x: number) => Math.round(((barMs(place.group.grid, ownBarAt(b, b.bar + x / px, f, length)) + place.track.offsetMs) / 1000) * wave.rate);
  return (
    <span className={s.fine} aria-hidden>
      {Array.from({ length: Math.ceil(width / TILE) }, (_, i) => (
        <Tile key={i} left={i * TILE} width={Math.min(TILE, width - i * TILE)} data={wave.data} at={at} ink={ink} sum={`${b.offset}/${b.bar}/${b.speed}/${b.loop}/${b.loopBars}/${px}`} />
      ))}
    </span>
  );
}

function Tile({ left, width, data, at, ink, sum }: { left: number; width: number; data: Uint8Array; at(x: number): number; ink: string; sum: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver((e) => setSeen(e.some((x) => x.isIntersecting)), { rootMargin: "300px" });
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const c = ref.current;
    if (!seen || !c) return;
    const h = c.clientHeight || 36;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.round(width * dpr));
    c.height = Math.round(h * dpr);
    const g = c.getContext("2d")!;
    g.fillStyle = ink;
    const step = 1 / dpr;
    let from = at(left);
    for (let x = 0; x < width; x += step) {
      const to = at(left + x + step);
      let v = 0;
      // a loop's seam reads backwards: one point is enough there
      for (let k = from, end = to > from && to - from < 4000 ? to : from + 1; k < end; k++) v = Math.max(v, data[k] ?? 0);
      const tall = Math.max(1, (v / 255) ** 0.7 * 0.94 * c.height);
      g.fillRect(Math.round(x * dpr), (c.height - tall) / 2, 1, tall);
      from = to;
    }
    // `sum` stands for everything `at` depends on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, sum, width, left, data, ink]);
  return <canvas ref={ref} style={{ left, width }} />;
}
