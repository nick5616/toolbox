/** Which songs' covers the body wears, and how much of it each holds. Pure. */

export interface SongLevel {
  id: string;
  /** How loud it stands in the mix, 0..1 (0 = not heard). */
  level: number;
  /** Whether it has a cover to show. */
  picture: boolean;
}

interface Stem {
  id: string;
  side: string;
}

interface Song {
  id: string;
  fader: number;
  muted: boolean;
}

/**
 * Each song's loudness as the faders, the crossfader, mutes and solos leave it.
 * `heard` is where the blend has put the faders (it knows the crossfader too);
 * the crossfader is read again here because a replayed take moves it alone.
 */
export function songLevels(songs: readonly Song[], stems: readonly Stem[], values: Readonly<Record<string, number>>, heard: Readonly<Record<string, number>>): Array<{ id: string; level: number }> {
  const on = (key: string) => (values[key] ?? 0) >= 0.5;
  const solo = stems.some((c) => on(`${c.id}/solo`) || on(`${c.side}/solo`));
  const x = values["master/xfade"] ?? 0;
  const cross = (id: string) => ((id === "a" && x > 0) || (id === "b" && x < 0) ? Math.max(0, Math.cos((x * Math.PI) / 2)) : 1);
  return songs.map((s) => {
    const mine = stems.filter((c) => c.side === s.id);
    const open = mine.filter((c) => !on(`${c.id}/mute`) && !on(`${c.side}/mute`) && (!solo || on(`${c.id}/solo`) || on(`${c.side}/solo`))).length;
    const fader = s.muted ? 0 : Math.min(heard[s.id] ?? s.fader, cross(s.id) < 0.001 ? 0 : cross(s.id));
    return { id: s.id, level: mine.length ? fader * (open / mine.length) : 0 };
  });
}

export interface Worn {
  /** The song in each place under the skin ("" = none). */
  ids: string[];
  /** Each place's share of the flesh. */
  shares: number[];
  /** The share of the songs with no cover: left as bare flesh. */
  bare: number;
}

export const nothingWorn = (places: number): Worn => ({ ids: Array.from({ length: places }, () => ""), shares: Array.from({ length: places }, () => 0), bare: 0 });

/**
 * The next frame's dress: the loudest songs with a cover take the places, each
 * stays in the place it has, and shares move there gently (`ease` 0..1), so a
 * song going quiet drains out of the skin before its place is given up.
 */
export function wear(was: Worn, songs: readonly SongLevel[], ease: number): Worn {
  const places = was.ids.length;
  const weight = (s: SongLevel) => Math.pow(Math.max(0, s.level), 1.6);
  const chosen = songs
    .filter((s) => s.picture && s.level > 0.02)
    .sort((a, b) => b.level - a.level)
    .slice(0, places);
  const none = songs.filter((s) => !s.picture).reduce((n, s) => n + weight(s), 0);
  const total = chosen.reduce((n, s) => n + weight(s), 0) + none;
  const share = (w: number) => (total > 0 ? w / total : 0);

  const ids = [...was.ids];
  const shares = [...was.shares];
  for (const s of chosen) {
    if (ids.includes(s.id)) continue;
    // an empty place, else the faintest one nobody louder is asking for
    let at = ids.indexOf("");
    if (at < 0) for (let i = 0; i < places; i++) if (!chosen.some((c) => c.id === ids[i]) && (at < 0 || shares[i]! < shares[at]!)) at = i;
    if (at < 0) continue;
    ids[at] = s.id;
    shares[at] = 0;
  }
  for (let i = 0; i < places; i++) {
    const s = chosen.find((c) => c.id === ids[i]);
    const want = s ? share(weight(s)) : 0;
    shares[i]! += (want - shares[i]!) * ease;
    // a song that left the stage, or has drained away, lets its place go
    if (!s && (shares[i]! < 0.004 || !songs.some((x) => x.id === ids[i]))) {
      ids[i] = "";
      shares[i] = 0;
    }
  }
  return { ids, shares, bare: was.bare + (share(none) - was.bare) * ease };
}
