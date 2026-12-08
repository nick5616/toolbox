import { describe, expect, it } from "vitest";
import vectors from "../../../../core/testdata/glam-faces.json";
import { FaceDataError, encodeFaceData, parseFaceData, parseStored } from "./format";

interface Vector {
  name: string;
  json: unknown;
  valid: boolean;
  faces?: number;
  point7?: [number, number, number];
  shape9?: number;
  pose12?: number;
}

describe("faces.json (shared vectors with Go)", () => {
  const vs = vectors as Vector[];
  it("has the shared cases", () => expect(vs.length).toBeGreaterThanOrEqual(10));

  it.each(vs.map((v) => [v.name, v] as const))("%s", (_name, v) => {
    if (!v.valid) {
      expect(() => parseStored(v.json)).toThrow(FaceDataError);
      return;
    }
    const d = parseFaceData(JSON.stringify(v.json));
    expect(d.faces.length).toBe(v.faces ?? 0);
    if (d.faces.length && v.point7) {
      const f = d.faces[0]!;
      expect([f.pts[21], f.pts[22], f.pts[23]]).toEqual(v.point7.map((x) => Math.fround(x)));
      expect(f.shapes[9]).toBe(Math.fround(v.shape9 ?? 0));
      expect(f.pose[12]).toBe(Math.fround(v.pose12 ?? 0));
    }
  });

  it("round-trips through encodeFaceData", () => {
    const v = vs.find((x) => x.valid && (x.faces ?? 0) > 1)!;
    const d = parseFaceData(v.json);
    const again = parseFaceData(JSON.stringify(encodeFaceData(d, { face: "64184e229b26", parts: "c6748b1253a9" }, 5)));
    expect(again.faces.length).toBe(d.faces.length);
    expect(Array.from(again.faces[0]!.pts)).toEqual(Array.from(d.faces[0]!.pts));
    expect(again.faces[1]!.moods).toEqual(d.faces[1]!.moods);
  });

  it("refuses text over 1 MiB", () => {
    expect(() => parseStored("x".repeat(1024 * 1024 + 1))).toThrow(FaceDataError);
  });
});
