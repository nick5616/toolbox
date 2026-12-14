/**
 * The desktop's wallpaper (Phase 28 §8.1): a token gradient, or a picture from
 * the Library read with `wholeImageUrl`.
 */
import { useEffect, useState } from "react";
import { pickFromLibrary } from "@/blocks/library-picker";
import { releaseImageUrl, wholeImageUrl } from "@/lib/wholeImage";
import { usePrefs, type Wallpaper } from "../prefs";

export const WALLPAPER_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"] as const;

/** Asks for a picture from the Library and makes it the wallpaper; false when nothing was chosen. */
export async function chooseWallpaper(): Promise<boolean> {
  const picked = await pickFromLibrary({ title: "Choose a wallpaper", exts: WALLPAPER_EXTENSIONS, multiple: false, confirmLabel: "Use as wallpaper" });
  const path = picked[0];
  if (!path) return false;
  usePrefs.getState().setWallpaper({ kind: "picture", path });
  return true;
}

/** The picture's URL while the wallpaper is one ("" until loaded, and when it can't be read). */
export function useWallpaperUrl(wallpaper: Wallpaper): { url: string; failed: boolean } {
  const path = wallpaper.kind === "picture" ? wallpaper.path : "";
  const [state, setState] = useState({ path: "", url: "", failed: false });
  useEffect(() => {
    if (!path) return;
    let alive = true;
    let made = "";
    wholeImageUrl(path).then(
      (u) => {
        made = u;
        if (alive) setState({ path, url: u, failed: false });
        else releaseImageUrl(u);
      },
      () => alive && setState({ path, url: "", failed: true }),
    );
    return () => {
      alive = false;
      if (made) releaseImageUrl(made);
    };
  }, [path]);
  if (!path || state.path !== path) return { url: "", failed: false };
  return { url: state.url, failed: state.failed };
}
