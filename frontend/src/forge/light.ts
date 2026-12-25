/**
 * Forge's runtime (Phase 28 Part B §B1): the light level on <html>
 * and pausing animation while the page is hidden.
 * The vocabulary itself is CSS (`styles/forge.css`); these are the few things
 * that need script. Mounted once by the desktop (and OS windows).
 */
import { useEffect } from "react";
import { usePrefs, type LightLevel } from "@/desktop/prefs";

/** Class names of the light vocabulary (styles/forge.css). */
export const LIGHT = {
  chrome: "forge-chrome",
  pulse: "forge-pulse",
  run: "forge-run",
  flow: "forge-flow",
  flare: "forge-flare",
} as const;

/** The current light level, applied to <html data-light>. */
export function applyLightLevel(level: LightLevel, reduceMotion: boolean): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.light = level;
  if (reduceMotion) root.dataset.reduceMotion = "";
  else delete root.dataset.reduceMotion;
}

/** Plays a Flare on an element once (finished / arrived). */
export function flare(el: Element | null | undefined, color?: string): void {
  if (!(el instanceof HTMLElement)) return;
  if (color) el.style.setProperty("--flare-color", color);
  el.classList.remove(LIGHT.flare);
  // Force a reflow so re-adding the class restarts the animation.
  void el.offsetWidth;
  el.classList.add(LIGHT.flare);
  el.addEventListener("animationend", () => el.classList.remove(LIGHT.flare), { once: true });
}

/**
 * Keeps <html> in step with the settings and marks the page hidden so animations pause.
 */
export function useForge(): void {
  const level = usePrefs((s) => s.light);
  const reduce = usePrefs((s) => s.reduceMotion);

  useEffect(() => applyLightLevel(level, reduce), [level, reduce]);

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      if (document.hidden) root.dataset.pageHidden = "";
      else delete root.dataset.pageHidden;
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
}
