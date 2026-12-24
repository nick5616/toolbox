/** Every song that was ever queued or stood on a stage, latest first, so anything can come back. Kept on this computer, across stages. */
import { create } from "zustand";

export interface Earlier {
  name: string;
  paths: string[];
}

const KEY = "jam.earlier";
const MOST = 1000;

function read(): Earlier[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as Earlier[];
    return Array.isArray(v) ? v.filter((x) => typeof x?.name === "string" && Array.isArray(x.paths) && x.paths.length > 0) : [];
  } catch {
    return [];
  }
}

export const useEarlier = create<{ list: Earlier[] }>(() => ({ list: read() }));

const same = (a: Earlier, b: Earlier) => a.paths.some((p) => b.paths.includes(p));

/** Notes songs as they come by; one noted before moves to the top with all the stems it ever had. */
export function remember(songs: readonly Earlier[]): void {
  let list = useEarlier.getState().list;
  for (const x of songs) {
    if (!x.paths.length) continue;
    const old = list.find((y) => same(x, y));
    const paths = [...new Set([...x.paths, ...(old?.paths ?? [])])];
    list = [{ name: x.name, paths }, ...list.filter((y) => y !== old)];
  }
  list = list.slice(0, MOST);
  useEarlier.setState({ list });
  window.localStorage.setItem(KEY, JSON.stringify(list));
}

export function forget(song: Earlier): void {
  const list = useEarlier.getState().list.filter((x) => x !== song);
  useEarlier.setState({ list });
  window.localStorage.setItem(KEY, JSON.stringify(list));
}
