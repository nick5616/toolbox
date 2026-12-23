import { describe, expect, it } from "vitest";
import vectors from "../../../core/arrange/names/vectors.json";
import { songName } from "./songName";

describe("song names", () => {
  it.each(vectors)("$path", ({ path, title, part }) => {
    expect(songName(path)).toEqual({ title, part });
  });
});
