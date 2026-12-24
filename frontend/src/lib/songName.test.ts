import { describe, expect, it } from "vitest";
import vectors from "../../../core/arrange/names/vectors.json";
import { setSongFolders, songName } from "./songName";

describe("song names", () => {
  it.each(vectors)("$path", (v) => {
    const { path, title, part } = v;
    if ("folder" in v) setSongFolders([path.replace(/[\\/][^\\/]*$/, "")]);
    expect(songName(path)).toEqual({ title, part });
  });
});
