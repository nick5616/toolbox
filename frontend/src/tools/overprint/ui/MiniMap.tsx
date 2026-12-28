/** The whole set on one strip: its shape by section, every track in its ink, and where you are. */
import { useEffect, useRef, type RefObject } from "react";
import { inkHex, type Print, type Row } from "../model";
import { HEAD } from "./bedState";
import { loudAt, ramp, stepOf, tintOf, type Heard } from "./loud";
import s from "./Bed.module.css";

const H = 34;

export function MiniMap({ print, rows, heard, scroll, px }: { print: Print; rows: Row[]; heard: Heard; scroll: RefObject<HTMLDivElement | null>; px: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const win = useRef<HTMLDivElement>(null);
  const bars = Math.max(1, print.bars);

  useEffect(() => {
    const c = canvas.current!;
    const draw = () => {
      const W = Math.max(1, c.clientWidth);
      c.width = W;
      c.height = H;
      const g = c.getContext("2d")!;
      const x = W / bars;
      for (const sec of print.sections) {
        g.fillStyle = tintOf(sec.name);
        g.globalAlpha = 0.16;
        g.fillRect(sec.bar * x, 0, sec.bars * x, H);
        g.globalAlpha = 1;
        g.fillRect(sec.bar * x, 0, Math.max(1, sec.bars * x - 1), 5);
      }
      const used = rows.filter((r) => r.blocks.length);
      const each = (H - 7) / Math.max(1, used.length);
      used.forEach((r, i) => {
        const shades = ramp(inkHex(r.ink));
        for (const b of r.blocks) {
          const step = Math.max(1, 2 / x);
          for (let at = b.bar; at < b.bar + b.bars; at += step) {
            const k = stepOf(loudAt(heard, r.trackId, at + 0.01));
            if (!k) continue;
            g.fillStyle = shades[k]!;
            g.fillRect(at * x, 6 + i * each, Math.max(0.6, Math.min(step, b.bar + b.bars - at) * x), Math.max(0.7, each - 0.3));
          }
        }
      });
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(c);
    return () => watch.disconnect();
  }, [print, rows, heard, bars]);

  useEffect(() => {
    const el = scroll.current!;
    const place = () => {
      const w = win.current!;
      const total = bars * px;
      w.style.left = `${Math.min(100, (100 * el.scrollLeft) / total)}%`;
      w.style.width = `${Math.min(100, (100 * (el.clientWidth - HEAD)) / total)}%`;
    };
    place();
    el.addEventListener("scroll", place, { passive: true });
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => {
      el.removeEventListener("scroll", place);
      watch.disconnect();
    };
  }, [scroll, px, bars]);

  const go = (e: { clientX: number }) => {
    const r = box.current!.getBoundingClientRect();
    const el = scroll.current!;
    el.scrollLeft = ((e.clientX - r.left) / r.width) * bars * px - (el.clientWidth - HEAD) / 2;
  };
  const here = (e: React.MouseEvent) => {
    const r = box.current!.getBoundingClientRect();
    const bar = ((e.clientX - r.left) / r.width) * bars;
    return print.sections.find((x) => bar >= x.bar && bar < x.bar + x.bars);
  };

  return (
    <div className={s.mini}>
      <span>Whole set</span>
      <div
        ref={box}
        className={s.miniBox}
        role="scrollbar"
        aria-label="The whole set"
        aria-orientation="horizontal"
        aria-valuenow={0}
        aria-controls="overprint-bed"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          go(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1) go(e);
          else e.currentTarget.title = here(e)?.name ?? "";
        }}
        onDoubleClick={(e) => {
          const sec = here(e);
          if (sec && scroll.current) scroll.current.scrollLeft = sec.bar * px - 20;
        }}
      >
        <canvas ref={canvas} />
        <div ref={win} className={s.miniWin} />
      </div>
    </div>
  );
}
