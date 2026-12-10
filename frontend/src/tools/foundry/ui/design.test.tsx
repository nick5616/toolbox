import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FoundryRunKind, FoundryStage as S } from "@/lib/api";
import { mkItem } from "@/foundry/fixtures";
import { CONDUIT_STAGES, STAGE_ORDINAL } from "@/foundry/selectors";
import { STAGE_LABEL } from "@/foundry/state";
import { GateGlyph, KindGlyph, ObeliskMark, StageGlyph, kindLabel, ringMarks } from "./glyphs";
import { loopHint, statusLine } from "./ItemCell";
import { rng, runeRings } from "./RuneField";

// vitest runs with cwd = frontend/; the glob only lists the files (CSS is not processed in tests).
const names = Object.keys(import.meta.glob("./*.css")).map((f) => f.slice(2));
const raw: Record<string, string> = Object.fromEntries(names.map((f) => [f, readFileSync(`src/tools/foundry/ui/${f}`, "utf8")]));
const tokens = raw["tokens.css"] ?? "";

/** The hex custom properties of the block that starts at `start`. */
function block(start: string): Record<string, string> {
  const i = tokens.indexOf(start);
  expect(i, start).toBeGreaterThanOrEqual(0);
  const body = tokens.slice(i, tokens.indexOf("}", i));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((m) => [m[1] as string, m[2] as string]));
}

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);
}
const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe("Obelisk tokens", () => {
  const themes: Array<[string, Record<string, string>]> = [
    ["Alabaster (light)", block('[data-design="foundry"] {')],
    ["Obelisk (dark)", block(':root[data-theme="dark"] [data-design="foundry"] {')],
  ];
  const inks = ["ichor", "aether", "verdigris", "sunstone", "ember", "pearl"].map((n) => `--fd-${n}-ink`);

  for (const [name, t] of themes) {
    for (const surface of ["--fd-stone", "--fd-stone-2", "--fd-void", "--fd-inset"]) {
      for (const ink of inks) {
        it(`${name}: ${ink} on ${surface} is at least 4.5:1`, () => {
          expect(t[ink] && t[surface]).toBeTruthy();
          expect(ratio(t[ink] as string, t[surface] as string)).toBeGreaterThanOrEqual(4.5);
        });
      }
      for (const text of ["--fd-text", "--fd-text-dim"]) {
        it(`${name}: ${text} on ${surface} is at least 4.5:1`, () => {
          expect(ratio(t[text] as string, t[surface] as string)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
    it(`${name}: defines every light with a base, -ink, -glow and -soft`, () => {
      for (const n of ["ichor", "aether", "verdigris", "sunstone", "ember", "pearl"]) {
        for (const suffix of ["", "-ink", "-glow", "-soft"]) expect(tokens, `--fd-${n}${suffix}`).toContain(`--fd-${n}${suffix}:`);
      }
    });
  }

  it("the dark values also apply under prefers-color-scheme: dark when the app theme is on system", () => {
    const media = block(':root:not([data-theme="light"]) [data-design="foundry"] {');
    expect(media["--fd-stone"]).toBe(themes[1]?.[1]["--fd-stone"]);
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
        <ObeliskMark />
        <KindGlyph kind={FoundryRunKind.KindBuild} />
        <StageGlyph stage={S.StageDone} decorative />
      </>,
    );
    const svgs = [...container.querySelectorAll("svg")];
    expect(svgs.map((s) => s.getAttribute("aria-label"))).toEqual(["Your check stage, step 7", "Gate: waiting for you", "Foundry", "Build run", null]);
    expect(svgs[4]?.getAttribute("aria-hidden")).toBe("true");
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

describe("rune field", () => {
  it("is the same picture for the same size (a seeded generator)", () => {
    expect(runeRings(1180, 720)).toEqual(runeRings(1180, 720));
    expect(runeRings(1180, 720)).not.toEqual(runeRings(960, 600));
    const a = rng(7);
    const b = rng(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
