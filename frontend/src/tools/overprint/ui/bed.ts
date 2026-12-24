/** What the parts of the bed share. */
import { createContext, useContext, type PointerEvent as ReactPointerEvent } from "react";
import type { Block, Doc, Print, Study } from "../model";
import type { Session } from "../session";
import type { Snap } from "../edit";
import type { SungLine } from "../words";

/** Width of the lane heads, px. */
export const HEAD = 204;

export type Lines = readonly (readonly [number, number])[];

export interface Item {
  label: string;
  run?: () => void;
  checked?: boolean;
  disabled?: boolean;
  /** A second line of small buttons beside the label. */
  play?: () => void;
  sub?: Item[];
  /** Ink swatches and a colour well. */
  colour?: { now: string; pick(ink: string, key?: string): void };
  /** A value to slide. */
  slide?: { now: number; min: number; max: number; step: number; said(v: number): string; set(v: number): void };
  /** Words to change; Enter keeps them. */
  text?: { now: string; set(v: string): void };
  /** Stays open after running (ticks). */
  stay?: boolean;
}

export type Grab = "move" | "trimL" | "trimR" | "slip" | "fadeIn" | "fadeOut";

export interface BedApi {
  session: Session;
  doc: Doc;
  /** The print as it is being shown (mid-drag included). */
  print: Print;
  px: number;
  snap: Snap;
  blade: boolean;
  selected: ReadonlySet<string>;
  studies: ReadonlyMap<string, Study>;
  lines(source: string): Lines;
  /** What a voice sings, line by line, in bars of its own recording at this tempo. */
  words(source: string): readonly SungLine[];
  /** Where a block stands while nothing is dragged: a moving one keeps the colour it had there. */
  home(block: string): number | undefined;
  grab(e: ReactPointerEvent, b: Block, how: Grab): void;
  /** Pressing an empty part of a lane: a marquee, or a stretch to ask for. */
  sweep(e: ReactPointerEvent, source: string): void;
  playFrom(bar: number): void;
  menu(at: { x: number; y: number }, items: () => Item[], title?: string): void;
  blockMenu(e: { clientX: number; clientY: number }, b: Block): void;
  hover(bar: number, block: string): void;
}

export const BedContext = createContext<BedApi | null>(null);
export const useBed = (): BedApi => useContext(BedContext)!;

export const barsText = (from: number, bars: number): string => {
  const a = Math.floor(from + 1e-6) + 1;
  const z = Math.ceil(from + bars - 1e-6);
  return z > a ? `bars ${a}–${z}` : `bar ${a}`;
};

/** "17.3" = bar 17, beat 3; a third part is the sixteenth. */
export const position = (bar: number): string => {
  const six = Math.round(bar * 16 * 100) / 100;
  const whole = Math.floor(six / 16);
  const beat = Math.floor((six - whole * 16) / 4);
  const rest = six - whole * 16 - beat * 4;
  return `${whole + 1}.${beat + 1}${rest > 0.01 ? `.${Math.round(rest) + 1}` : ""}`;
};
