/** The models' bytes, fetched in the page (the Wails bindings and /media URLs live there), once per window. */
import type { ModelBytes } from "./mediapipe";

let cached: Promise<ModelBytes> | null = null;

/** Throws the AppError `dependency_missing` when the models aren't installed. */
export function loadModelBytes(): Promise<ModelBytes> {
  if (!cached) {
    cached = (async () => {
      const [{ GlamService }, { fetchAll }] = await Promise.all([import("@/lib/api"), import("@/viz/analysis")]);
      const urls = await GlamService.ModelURLs();
      const [face, parts] = await Promise.all([fetchAll(urls.face), fetchAll(urls.parts)]);
      return { face, parts };
    })();
    // A failure (not installed yet) must not stick.
    cached.catch(() => {
      cached = null;
    });
  }
  return cached;
}
