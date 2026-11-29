/**
 * Decoded sounds for the player: a flipbook's sound IDs and its music come
 * from `FlipbookService.SoundURL/MusicURL` (the media route, never a socket).
 * Without an AudioContext (tests, a locked-down webview) every buffer is null
 * and the Stage plays silently.
 */
import type { SoundSource } from "@/flipbook/api";
import { FlipbookService } from "@/lib/api";

let ctx: AudioContext | null | undefined;
function decoder(): AudioContext | null {
  if (ctx !== undefined) return ctx;
  try {
    ctx = typeof AudioContext === "function" ? new AudioContext() : null;
  } catch {
    ctx = null;
  }
  return ctx;
}

async function decode(url: string): Promise<AudioBuffer | null> {
  const c = decoder();
  if (!c || !url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await c.decodeAudioData(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export function createSoundSource(projectId: string): SoundSource {
  const cache = new Map<string, Promise<AudioBuffer | null>>();
  const once = (key: string, load: () => Promise<AudioBuffer | null>) => {
    let p = cache.get(key);
    if (!p) {
      p = load();
      cache.set(key, p);
    }
    return p;
  };
  return {
    sound: (id) => once(`s:${id}`, async () => decode(await FlipbookService.SoundURL(projectId, id))),
    music: () => once("music", async () => decode(await FlipbookService.MusicURL(projectId))),
  };
}
