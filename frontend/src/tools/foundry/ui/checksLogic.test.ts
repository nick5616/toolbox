import { describe, expect, it } from "vitest";
import type { FoundryManualTest } from "@/lib/api";
import { approveBlocker, bytesToBase64, canApprove, canSendBack, imageToPngBase64, isPng, pastedImage, progress, resultOf, roundChip, sendBackBlocker } from "./checksLogic";

const card = (id: string, result: string, extra: Partial<FoundryManualTest> = {}): FoundryManualTest => ({
  id,
  title: id,
  steps: [],
  expected: "",
  result,
  note: "",
  shots: [],
  round: 0,
  ...extra,
});

describe("checks rules", () => {
  it("counts marked and broken cards; Skip counts as marked", () => {
    const cs = [card("M1", "works"), card("M2", "skipped"), card("M3", "broken"), card("M4", "untested"), card("M5", "bogus")];
    expect(progress(cs)).toEqual({ total: 5, marked: 3, broken: 1 });
    expect(resultOf(cs[4]!)).toBe("untested");
  });

  it("approve needs every card marked", () => {
    expect(canApprove([card("M1", "works"), card("M2", "skipped")])).toBe(true);
    expect(canApprove([card("M1", "works"), card("M2", "untested")])).toBe(false);
    expect(canApprove([])).toBe(true);
    expect(approveBlocker([card("M1", "untested")])).toMatch(/last card/);
    expect(approveBlocker([card("M1", "untested"), card("M2", "untested"), card("M3", "works")])).toMatch(/other 2 cards/);
    expect(approveBlocker([card("M1", "works")])).toBe("");
  });

  it("send back needs a Doesn't or a general note", () => {
    const ok = [card("M1", "works")];
    expect(canSendBack(ok, "")).toBe(false);
    expect(canSendBack(ok, "   ")).toBe(false);
    expect(canSendBack(ok, "the header is off")).toBe(true);
    expect(canSendBack([card("M1", "broken")], "")).toBe(true);
    expect(sendBackBlocker(ok, "")).not.toBe("");
    expect(sendBackBlocker(ok, "x")).toBe("");
  });

  it("shows a round chip only for results from an earlier round", () => {
    expect(roundChip(card("M1", "works", { round: 0 }), 1)).toBe("round 1");
    expect(roundChip(card("M1", "works", { round: 1 }), 1)).toBe("");
    expect(roundChip(card("M1", "untested", { round: 0 }), 2)).toBe("");
    expect(roundChip(card("M1", "broken", { round: 1 }), 3)).toBe("round 2");
  });
});

describe("pasted pictures", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 250, 255]);
  const blobOf = (b: Uint8Array) => ({ arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }) as unknown as Blob;

  it("encodes bytes as base64, also past the chunk size", () => {
    expect(bytesToBase64(Uint8Array.from([72, 105]))).toBe("SGk=");
    const big = new Uint8Array(100_000).fill(65);
    expect(atob(bytesToBase64(big))).toBe("A".repeat(100_000));
  });

  it("sends a PNG as it is", async () => {
    expect(isPng(png)).toBe(true);
    expect(isPng(Uint8Array.from([1, 2, 3, 4]))).toBe(false);
    expect(await imageToPngBase64(blobOf(png))).toBe(bytesToBase64(png));
  });

  it("finds the first image in the clipboard data", () => {
    const f = new File(["x"], "a.png", { type: "image/png" });
    const data = {
      items: [
        { kind: "string", type: "text/plain", getAsFile: () => null },
        { kind: "file", type: "image/png", getAsFile: () => f },
      ],
    } as unknown as DataTransfer;
    expect(pastedImage(data)).toBe(f);
    expect(pastedImage({ items: [{ kind: "string", type: "text/plain", getAsFile: () => null }] } as unknown as DataTransfer)).toBeNull();
    expect(pastedImage(null)).toBeNull();
  });
});
