/**
 * The covers on the body: finds them, makes each a small picture once, and says
 * every frame how the songs playing share the skin.
 */
import { SKIN_SLOTS, type BodyRenderer, type SkinMix } from "@/blocks/looks/body";
import { coverPicture, loadCovers, useCovers } from "@/lib/covers";
import { useJam } from "../store";
import { nothingWorn, songLevels, wear } from "./skinMix";

const SIDE = 320;

export interface Skinned {
  image: ImageBitmap;
  /** The colour the picture throws as light, 0..1. */
  tint: [number, number, number];
}

/** The mean of a picture, its vivid parts counting most, brought up to a light's brightness. */
function tintOf(image: ImageBitmap): [number, number, number] {
  const c = document.createElement("canvas");
  c.width = c.height = 16;
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return [0.5, 0.5, 0.6];
  g.drawImage(image, 0, 0, 16, 16);
  const d = g.getImageData(0, 0, 16, 16).data;
  const sum: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) {
    const w = 0.04 + (Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!)) / 255;
    for (let k = 0; k < 3; k++) sum[k]! += d[i + k]! * w;
  }
  const top = Math.max(...sum, 1);
  return [(sum[0] / top) * 0.85, (sum[1] / top) * 0.85, (sum[2] / top) * 0.85];
}

const made = new Map<string, Skinned | null>();

/** The small copy of a cover, or null while it is being made (asked for once). */
function skinned(url: string): Skinned | null {
  const had = made.get(url);
  if (had !== undefined) return had;
  made.set(url, null);
  if (made.size > 48) made.delete(made.keys().next().value!);
  void coverPicture(url)
    .then((full) => (full ? createImageBitmap(full, { resizeWidth: SIDE, resizeHeight: SIDE, resizeQuality: "high" }) : null))
    .then((image) => {
      if (image) made.set(url, { image, tint: tintOf(image) });
    })
    .catch(() => made.delete(url));
  return null;
}

/** Dresses one body. Call once a frame; returns the mix to render it with. */
export function dresser(body: BodyRenderer): (dt: number) => SkinMix | undefined {
  let worn = nothingWorn(SKIN_SLOTS);
  let channels: unknown = null;
  let asked = "";
  /** The last picture of each place, so a song draining out keeps it though its stems have gone. */
  const shown: Array<Skinned | null> = worn.ids.map(() => null);
  return (dt) => {
    const state = useJam.getState();
    if (state.channels !== channels) {
      channels = state.channels;
      const paths = state.channels.map((c) => c.path).join("\n");
      if (paths !== asked) {
        asked = paths;
        const by = new Map<string, string[]>();
        for (const c of state.channels) by.set(c.side, [...(by.get(c.side) ?? []), c.path]);
        void loadCovers([...by.values()]);
      }
    }
    const urls = useCovers.getState().by;
    const pictures = new Map<string, Skinned | null>();
    const songs = songLevels(state.streams, state.channels, Object.keys(state.pending).length ? { ...state.values, ...state.pending } : state.values, state.heard).map((s) => {
      const url = state.channels.map((c) => (c.side === s.id ? urls[c.path] : "")).find(Boolean);
      const picture = url ? skinned(url) : null;
      pictures.set(s.id, picture);
      return { ...s, picture: !!picture };
    });
    worn = wear(worn, songs, Math.min(1, dt * 3));
    const tint: [number, number, number] = [0, 0, 0];
    let weight = 0;
    worn.ids.forEach((id, i) => {
      const now = id ? (pictures.get(id) ?? shown[i] ?? null) : null;
      shown[i] = now;
      body.picture(i, now?.image ?? null);
      const share = now ? worn.shares[i]! : 0;
      if (!share) return;
      weight += share;
      for (let k = 0; k < 3; k++) tint[k]! += now!.tint[k]! * share;
    });
    if (weight < 0.002) return undefined;
    return { shares: worn.shares, bare: worn.bare, tint: [tint[0] / weight, tint[1] / weight, tint[2] / weight] };
  };
}
