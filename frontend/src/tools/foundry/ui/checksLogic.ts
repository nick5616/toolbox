/** Pure rules of the your-check gate (SPEC §9.4). */
import type { FoundryManualTest } from "@/lib/api";

export type CheckResult = "untested" | "works" | "broken" | "skipped";

export function resultOf(c: Pick<FoundryManualTest, "result">): CheckResult {
  return c.result === "works" || c.result === "broken" || c.result === "skipped" ? c.result : "untested";
}

export interface CheckProgress {
  total: number;
  marked: number;
  broken: number;
}

export function progress(checks: readonly FoundryManualTest[]): CheckProgress {
  let marked = 0;
  let broken = 0;
  for (const c of checks) {
    const r = resultOf(c);
    if (r !== "untested") marked++;
    if (r === "broken") broken++;
  }
  return { total: checks.length, marked, broken };
}

/** Approve needs every card marked (Skip counts). No cards = nothing to check. */
export function canApprove(checks: readonly FoundryManualTest[]): boolean {
  const p = progress(checks);
  return p.marked === p.total;
}

/** Send back needs at least one Doesn't or a general note. */
export function canSendBack(checks: readonly FoundryManualTest[], general: string): boolean {
  return progress(checks).broken > 0 || general.trim() !== "";
}

/** Why Approve is off ("" = it's on). */
export function approveBlocker(checks: readonly FoundryManualTest[]): string {
  const p = progress(checks);
  const left = p.total - p.marked;
  if (left === 0) return "";
  return left === 1 ? "Mark the last card first (Skip counts)" : `Mark the other ${left} cards first (Skip counts)`;
}

export function sendBackBlocker(checks: readonly FoundryManualTest[], general: string): string {
  return canSendBack(checks, general) ? "" : "Mark a card as Doesn't work, or write a general note";
}

/**
 * "round n" for a result that came from an earlier round (the item's current
 * round is `current`; round 0 is the first build, so its check is round 1).
 * "" for results given this round and for untested cards.
 */
export function roundChip(c: FoundryManualTest, current: number): string {
  if (resultOf(c) === "untested" || c.round >= current) return "";
  return `round ${c.round + 1}`;
}

/** Base64 (no data-URL prefix) of bytes, without blowing the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(s);
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];
export function isPng(bytes: Uint8Array): boolean {
  return PNG_MAGIC.every((b, i) => bytes[i] === b);
}

/** The first image on a paste event's clipboard, if any. */
export function pastedImage(data: DataTransfer | null): File | null {
  if (!data) return null;
  for (const it of Array.from(data.items)) {
    if (it.kind === "file" && it.type.startsWith("image/")) {
      const f = it.getAsFile();
      if (f) return f;
    }
  }
  return null;
}

/** A pasted image as PNG base64: PNGs are sent as they are, other formats are redrawn as PNG. */
export async function imageToPngBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isPng(bytes)) return bytesToBase64(bytes);
  const bmp = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This window can't convert the picture");
    ctx.drawImage(bmp, 0, 0);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    if (!blob) throw new Error("This window can't convert the picture");
    return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
  } finally {
    bmp.close();
  }
}
