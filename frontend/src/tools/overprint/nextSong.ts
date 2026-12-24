/** Which song the "next song" panel follows; null = it is shut. */
import { create } from "zustand";

export const useNextSong = create<{ after: string | null }>(() => ({ after: null }));

/** Opens the panel for the song after the one this section is in ("" = the last). */
export function openSong(after: string): void {
  useNextSong.setState({ after });
}
