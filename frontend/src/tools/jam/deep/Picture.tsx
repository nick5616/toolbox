/**
 * One instrument's canvas and the loop that draws it: it follows its box, holds
 * the pointer through a drag, takes keys while focused, and draws only while it
 * can be seen. Reduced motion keeps the picture and the meters, and stills the
 * rest.
 */
import { useEffect, useMemo, useRef } from "react";
import { useReducedMotion } from "@/blocks/cabinet/SceneCanvas";
import type { PointerKind } from "@/blocks/deep/types";
import { frameOf, hostFor } from "./host";
import type { Instrument } from "./instruments";
import s from "./deep.module.css";

export function Picture({ inst, onSay }: { inst: Instrument; onSay(line: string): void }) {
  const box = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const stillRef = useRef(still);
  stillRef.current = still;
  const say = useRef(onSay);
  say.current = onSay;
  const scene = useMemo(() => inst.scene(hostFor(11)), [inst]);

  useEffect(() => {
    const holder = box.current;
    if (!holder) return;
    const canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    canvas.dataset.tipOff = "";
    canvas.setAttribute("role", "application");
    canvas.setAttribute("aria-label", `${inst.name}. ${inst.keys}`);
    holder.append(canvas);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let w = 0;
    let h = 0;
    let dpr = 1;
    let raf = 0;
    let last = 0;
    let t = 0;
    let said = "";
    let seen = true;

    const size = () => {
      const r = holder.getBoundingClientRect();
      // a picture keeps its proportions; the frame takes the rest
      w = Math.floor(Math.min(r.width, r.height * 2.3));
      h = Math.floor(Math.min(r.height, r.width / 1.25));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    };
    const frame = (dt: number) => frameOf(inst.short, stillRef.current ? 0 : t, stillRef.current ? 0 : dt);
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || !seen || w < 40 || h < 40) return;
      if (last && now - last < 24) return;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      t += dt;
      const f = frame(dt);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      scene.draw(ctx, w, h, f);
      const line = scene.say(f);
      if (line !== said) {
        said = line;
        say.current(line);
      }
    };
    size();
    raf = requestAnimationFrame(draw);
    const ro = new ResizeObserver(size);
    ro.observe(holder);
    const io = new IntersectionObserver((es) => (seen = es.some((e) => e.isIntersecting)));
    io.observe(holder);

    let held = false;
    const point = (kind: PointerKind, e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return scene.pointer(kind, e.clientX - r.left, e.clientY - r.top, frame(0));
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture?.(e.pointerId);
      held = true;
      canvas.style.cursor = point("down", e) ? "grabbing" : "default";
    };
    const move = (e: PointerEvent) => {
      const taken = point(held ? "move" : "hover", e);
      if (!held) canvas.style.cursor = taken ? "grab" : "default";
    };
    const up = (e: PointerEvent) => {
      if (!held) return;
      held = false;
      point("up", e);
      canvas.style.cursor = "grab";
    };
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Escape" || e.key === "Tab") return;
      const down_ = e.type === "keydown";
      if (scene.key(e.key.length === 1 ? e.key.toLowerCase() : e.key, down_, frame(0))) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    // a held key must not stick when the hand goes elsewhere
    const blur = () => void scene.key(" ", false, frame(0));
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("keydown", key); // the picture's own keys, while it has focus
    canvas.addEventListener("keyup", key);
    if (inst.short === "gear") canvas.addEventListener("blur", blur);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      canvas.remove();
    };
  }, [scene, inst]);

  return <div ref={box} className={s.picture} />;
}
