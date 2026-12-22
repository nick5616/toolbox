/**
 * The knobs and presets, as Go reads them (modules/cabinet/presets.json).
 * This fails when the file is stale; `npx vitest run -u src/blocks/cabinet/presets.export.test.ts` writes it.
 */
import { describe, expect, it } from "vitest";
import { EFFECTS } from "./registry";

function exported(): string {
  const list = EFFECTS.map((e) => ({
    id: e.id,
    name: e.name,
    params: e.dsp.params.map((p) => ({ id: p.id, label: p.label, min: p.min, max: p.max, def: p.def, scale: p.scale ?? "lin" })),
    presets: e.presets.map((p) => ({ id: p.id, name: p.name, params: p.params, seed: p.seed ?? 1 })),
  }));
  return `${JSON.stringify(list, null, 1)}\n`;
}

describe("modules/cabinet/presets.json", () => {
  it("matches the effects", async () => {
    await expect(exported()).toMatchFileSnapshot("../../../../modules/cabinet/presets.json");
  });
});
