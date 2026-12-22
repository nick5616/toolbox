/** What every study is: a thing mounted in a box, drawn once a frame. */
import type { Player } from "./player";
import type { Song } from "./song";

export interface StudyCtx {
  song: Song;
  player: Player;
  reduced: boolean;
}

export interface Study {
  frame(dt: number, time: number): void;
  resize(): void;
  dispose(): void;
}

export interface StudyDef {
  id: string;
  tool: "horizon" | "overprint" | "jam" | "renderer";
  name: string;
  /** How you touch it, one line. */
  hint: string;
  /** The room it hangs in. */
  room: "light" | "wall" | "dark";
  mount(box: HTMLElement, ctx: StudyCtx): Study;
}

/** A canvas filling `box`, with its size kept. */
export function fillCanvas(box: HTMLElement, label: string): { canvas: HTMLCanvasElement; size(): { w: number; h: number; dpr: number } } {
  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", label);
  box.appendChild(canvas);
  return {
    canvas,
    size: () => ({ w: Math.max(1, box.clientWidth), h: Math.max(1, box.clientHeight), dpr: Math.min(2, window.devicePixelRatio || 1) }),
  };
}

/** Pointer position in CSS px of the element. */
export function at(el: HTMLElement, e: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
