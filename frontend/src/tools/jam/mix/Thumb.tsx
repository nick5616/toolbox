/**
 * A song's cover, small, in a list. Nothing is asked for until its row is in
 * sight (the list of songs can hold a thousand), and the rows that come into
 * sight together are asked for together.
 */
import { useEffect, useRef, useState } from "react";
import { loadCovers, useCovers } from "@/lib/covers";
import s from "./mix.module.css";

const waiting = new Map<Element, () => void>();
let batch: string[][] = [];
let timer = 0;
let watch: IntersectionObserver | null = null;

/** Gathers what was asked for in one turn of the hand. */
export function askSoon(files: readonly string[]): void {
  batch.push([...files]);
  if (timer) return;
  timer = window.setTimeout(() => {
    const songs = batch;
    batch = [];
    timer = 0;
    void loadCovers(songs);
  }, 80);
}

function onSight(el: Element, seen: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") return () => undefined;
  watch ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      waiting.get(e.target)?.();
      waiting.delete(e.target);
      watch!.unobserve(e.target);
    }
  });
  waiting.set(el, seen);
  watch.observe(el);
  return () => {
    waiting.delete(el);
    watch?.unobserve(el);
  };
}

export function Thumb({ files }: { files: readonly string[] }) {
  const el = useRef<HTMLSpanElement>(null);
  const [sighted, setSighted] = useState(false);
  const url = useCovers((c) => (files[0] ? (c.by[files[0]] ?? "") : ""));
  const key = files.join("\n");
  useEffect(
    () =>
      onSight(el.current!, () => {
        setSighted(true);
        askSoon(key.split("\n"));
      }),
    [key],
  );
  return (
    <span ref={el} className={s.thumb} aria-hidden="true">
      {sighted && url && <img src={url} alt="" decoding="async" draggable={false} />}
    </span>
  );
}
