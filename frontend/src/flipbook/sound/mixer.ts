/**
 * Decoding helpers for the player: a media URL → AudioBuffer, cached. The URL
 * resolvers are injected (the UI passes `FlipbookService.SoundURL/MusicURL`
 * wrapped in a function), so this file never imports bindings.
 */
import type { SoundSource } from "../api";

export interface SoundSourceDeps {
  ctx: Pick<BaseAudioContext, "decodeAudioData">;
  /** A media URL for a sound ID in this flipbook ("" or a throw = missing). */
  soundUrl(id: string): Promise<string>;
  /** A media URL for the music file, or "" when there is none. */
  musicUrl(): Promise<string>;
  fetch?: (url: string) => Promise<Pick<Response, "ok" | "arrayBuffer">>;
}

export async function decodeUrl(
  deps: Pick<SoundSourceDeps, "ctx" | "fetch">,
  url: string,
): Promise<AudioBuffer | null> {
  const f = deps.fetch ?? ((u: string) => fetch(u));
  try {
    const res = await f(url);
    if (!res.ok) return null;
    return await deps.ctx.decodeAudioData(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/** A SoundSource that decodes on first use and caches by sound ID (music by URL). */
export function createSoundSource(deps: SoundSourceDeps): SoundSource & { clear(id?: string): void } {
  const sounds = new Map<string, Promise<AudioBuffer | null>>();
  let music: { url: string; buf: Promise<AudioBuffer | null> } | null = null;
  return {
    sound(id) {
      let p = sounds.get(id);
      if (!p) {
        p = deps
          .soundUrl(id)
          .then((url) => (url ? decodeUrl(deps, url) : null))
          .catch(() => null);
        sounds.set(id, p);
        // A failure isn't cached forever.
        void p.then((b) => {
          if (!b && sounds.get(id) === p) sounds.delete(id);
        });
      }
      return p;
    },
    async music() {
      let url = "";
      try {
        url = await deps.musicUrl();
      } catch {
        return null;
      }
      if (!url) return null;
      if (!music || music.url !== url) music = { url, buf: decodeUrl(deps, url) };
      return music.buf;
    },
    clear(id) {
      if (id === undefined) {
        sounds.clear();
        music = null;
      } else sounds.delete(id);
    },
  };
}
