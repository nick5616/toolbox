/** A second song for the mashup studies: `?stems2=…` or a made-up one. */
import { demo, fromUrls } from "./load";
import type { Player } from "./player";
import type { Song } from "./song";

export function secondSong(onReady: (b: { song: Song; player: Player }) => void): () => void {
  const q = new URLSearchParams(location.search);
  const urls = q.get("stems2")?.split(",").filter(Boolean);
  let held: Player | null = null;
  let dead = false;
  const take = (b: { song: Song; player: Player }) => {
    if (dead) return b.player.dispose();
    held = b.player;
    onReady(b);
  };
  if (urls?.length) void fromUrls(urls, q.get("name2") ?? "Second song").then(take);
  else take(demo("Tin Orchard", 21));
  return () => {
    dead = true;
    held?.dispose();
  };
}
