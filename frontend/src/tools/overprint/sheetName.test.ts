import { describe, expect, it } from "vitest";
import { clever, stamp, titleOf } from "./sheetName";

describe("a sheet's own name", () => {
  it.each([
    [["Acid Marble", "Neon Dunes"], "Acid Dunes"],
    [["Acid Marble", "Neon Dunes", "Primary Poster"], "Acid Dunes & the Posters"],
    [["The Band - Shape of Glass (Official Audio)", "Somebody - Burning Lanterns"], "Shape of Lanterns"],
    [["Toxic", "Royals"], "Toyals"],
    [["Acid Marble", "Neon Dunes", "One Two", "Red Tide", "Low Sun"], "Acid Dunes & the Other Three"],
  ])("%j", (songs, want) => expect(clever(songs)).toBe(want));
  it("isn't one that is taken, while there are others", () => {
    expect(clever(["Acid Marble", "Neon Dunes"], ["Acid Dunes · Dec 24, 3:07 PM"])).toBe("Neon Marble");
    expect(clever(["Halo"], [])).toMatch(/^Halo ./);
    expect(clever([])).toBe("");
  });
  it("reads a title out of a file's name", () => {
    expect(titleOf("01 Bohemian Song - Remastered 2011")).toBe("Bohemian Song");
    expect(titleOf("artist_name - my_song (feat. x) [live]")).toBe("my song");
  });
  it("ends with when it was made", () => {
    expect(stamp(new Date(2026, 11, 24, 15, 7))).toBe("Dec 24, 3:07 PM");
    expect(stamp(new Date(2026, 0, 2, 0, 30))).toBe("Jan 2, 12:30 AM");
  });
});
