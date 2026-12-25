import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FoundryRunKind, FoundryStage as S } from "@/lib/api";
import { mkItem } from "@/foundry/fixtures";
import { CONDUIT_STAGES, STAGE_ORDINAL } from "@/foundry/selectors";
import { STAGE_LABEL } from "@/foundry/state";
import { GateGlyph, KindGlyph, StageGlyph, kindLabel, ringMarks } from "./glyphs";
import { loopHint, statusLine } from "./ItemCell";

// vitest runs with cwd = frontend/; the glob only lists the files (CSS is not processed in tests).
const names = Object.keys(import.meta.glob("./*.css")).map((f) => f.slice(2));
const raw: Record<string, string> = Object.fromEntries(names.map((f) => [f, readFileSync(`src/tools/foundry/ui/${f}`, "utf8")]));
const tokens = raw["tokens.css"] ?? "";

describe("Foundry's colours", () => {
  it("are the app's own: no colour of its own but the scrim", () => {
    const own = [...tokens.matchAll(/(--fd-[\w-]+):\s*([^;]+);/g)].filter((m) => /#|rgb/.test(m[2] as string)).map((m) => m[1]);
    expect(own).toEqual(["--fd-scrim"]);
  });
  it("gives every stage a base, an ink and a soft fill", () => {
    for (const n of ["ichor", "aether", "verdigris", "sunstone", "ember", "pearl"]) for (const suffix of ["", "-ink", "-soft"]) expect(tokens).toContain(`--fd-${n}${suffix}:`);
  });
});

describe("Foundry's CSS", () => {
  const modules = names.filter((f) => f !== "tokens.css");
  it("has component styles to check", () => {
    expect(modules.length).toBeGreaterThan(8);
  });
  it("takes every colour from tokens (no colour literals outside tokens.css)", () => {
    for (const f of modules) {
      const css = (raw[f] ?? "").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(css, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css, f).not.toMatch(/\brgba?\(/);
      expect(css, f).not.toMatch(/\bhsla?\(/);
    }
  });
  it("stops all motion under prefers-reduced-motion", () => {
    expect((raw["foundry.module.css"] ?? "")).toMatch(/prefers-reduced-motion: reduce[\s\S]*animation: none !important/);
  });
  it("only animates with transform and opacity", () => {
    for (const f of modules) {
      const css = (raw[f] ?? "");
      for (const kf of css.matchAll(/@keyframes\s+\w+\s*\{([\s\S]*?)\n\}/g)) {
        const props = [...(kf[1] ?? "").matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
        for (const p of props) expect(["transform", "opacity"], `${f}: ${p}`).toContain(p);
      }
    }
  });
});

describe("glyphs", () => {
  it("draws as many marks on a stage ring as the stage's order", () => {
    for (const s of CONDUIT_STAGES) expect(ringMarks(STAGE_ORDINAL[s])).toHaveLength(STAGE_ORDINAL[s]);
    const { container } = render(<StageGlyph stage={S.StageVerifying} />);
    expect(container.querySelectorAll("line")).toHaveLength(5);
  });

  it("labels every glyph for assistive tech unless it is decorative", () => {
    const { container } = render(
      <>
        <StageGlyph stage={S.StageYourCheck} />
        <GateGlyph />
        <KindGlyph kind={FoundryRunKind.KindBuild} />
        <StageGlyph stage={S.StageDone} decorative />
      </>,
    );
    const svgs = [...container.querySelectorAll("svg")];
    expect(svgs.map((s) => s.getAttribute("aria-label"))).toEqual(["Your check stage, step 7", "Gate: waiting for you", "Build run", null]);
    expect(svgs[3]?.getAttribute("aria-hidden")).toBe("true");
  });

  it("has a label for every run kind", () => {
    for (const k of Object.values(FoundryRunKind).filter((k) => k !== "")) expect(kindLabel(k)).not.toBe("Agent run");
  });

  it("names every stage", () => {
    for (const s of CONDUIT_STAGES) expect(STAGE_LABEL[s]).not.toBe("");
  });
});

describe("item cell text", () => {
  it("hints at loops", () => {
    expect(loopHint(mkItem("F-1", S.StageFixing, { fixLoops: 2 }), 3)).toBe("fix 2/3");
    expect(loopHint(mkItem("F-1", S.StageReworking, { round: 2 }), 3)).toBe("round 2");
    expect(loopHint(mkItem("F-1", S.StageBuilding), 3)).toBe("");
  });
  it("shows the live activity while running, the waiting text or the problem otherwise", () => {
    expect(statusLine(mkItem("F-1", S.StageBuilding), "running tests")).toBe("running tests");
    expect(statusLine(mkItem("F-1", S.StageQueued, { waiting: "waiting for a spec slot" }), "")).toBe("waiting for a spec slot");
    expect(statusLine(mkItem("F-1", S.StageStuck, { problem: { code: "x", message: "Tests never ran" } as never }), "")).toBe("Tests never ran");
  });
});
