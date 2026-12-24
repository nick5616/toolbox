/** Pictures that move draw only while someone can see them. */
import { useEffect, useRef, type RefObject } from "react";
import { useWindowHandle } from "./context";

/** True while this window can be seen: not minimised, not behind a maximised one, the app not hidden. Read it in a loop. */
export function useSeen(): RefObject<boolean> {
  const win = useWindowHandle();
  const seen = useRef(true);
  useEffect(() => {
    const look = () => void (seen.current = !document.hidden && win?.getInfo().visible !== false);
    look();
    const off = win?.subscribe(look);
    document.addEventListener("visibilitychange", look);
    return () => {
      off?.();
      document.removeEventListener("visibilitychange", look);
    };
  }, [win]);
  return seen;
}

/** How often a hidden picture looks whether it is seen again, ms. */
const LOOK_MS = 250;

/** Calls `draw` every frame while seen, every other while `resting` (nothing plays, nobody touches it); hidden, it costs next to nothing. Returns its end. */
export function frames(draw: (now: number) => void, seen: { readonly current: boolean }, resting?: () => boolean): () => void {
  let odd = false;
  let raf = 0;
  let timer = 0;
  let gone = false;
  const next = () => {
    if (gone) return;
    if (seen.current) raf = requestAnimationFrame(step);
    else timer = window.setTimeout(next, LOOK_MS);
  };
  const step = (now: number) => {
    next();
    odd = !odd;
    if (odd && resting?.()) return;
    draw(now);
  };
  next();
  return () => {
    gone = true;
    cancelAnimationFrame(raf);
    window.clearTimeout(timer);
  };
}
