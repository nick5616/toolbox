import { describe, expect, it } from "vitest";
import { tame } from "./tame";

describe("tame", () => {
  it("puts safe pow and normalize after the precision line", () => {
    const out = tame("#version 300 es\nprecision highp float;out vec4 o;void main(){o=vec4(pow(o.x,2.));}");
    expect(out.indexOf("#define pow tPow")).toBeGreaterThan(out.indexOf("precision highp float;"));
    expect(out.indexOf("#define pow tPow")).toBeLessThan(out.indexOf("void main"));
  });
  it("goes after the version when there is no precision line", () => {
    expect(tame("#version 300 es\nin vec3 n;void main(){gl_Position=vec4(normalize(n),1.);}")).toMatch(/^#version 300 es\n/);
  });
  it("leaves shaders that need nothing alone", () => expect(tame("#version 300 es\nvoid main(){}")).toBe("#version 300 es\nvoid main(){}"));
});
