import { describe, expect, it } from "vitest";
import { InboxKind, type InboxItem } from "@/lib/api";
import { EMPTY_SELECTION, asSuggestion, clickSelect, destForKey, isWebLink, itemTitle, paintSelect, prune, rangeIds, whenLabel } from "./model";

const item = (over: Partial<InboxItem>): InboxItem => ({
  id: "x",
  kind: InboxKind.InboxText,
  text: "",
  path: "",
  url: "",
  source: "",
  project: "",
  createdAt: 0,
  doneAt: 0,
  routedTo: "",
  ...over,
});

describe("inbox model", () => {
  const order = ["a", "b", "c", "d", "e"];

  it("keys 1 to 5 map to the five destinations", () => {
    expect(["1", "2", "3", "4", "5"].map((k) => destForKey(k)?.dest)).toEqual(["note", "project", "later", "board", "discard"]);
    expect(destForKey("6")).toBeUndefined();
  });

  it("plain click selects one, ctrl toggles, shift ranges from the anchor", () => {
    let s = clickSelect(EMPTY_SELECTION, order, "b", { shift: false, ctrl: false });
    expect([...s.ids]).toEqual(["b"]);
    s = clickSelect(s, order, "d", { shift: true, ctrl: false });
    expect([...s.ids]).toEqual(["b", "c", "d"]);
    expect(s.anchor).toBe("b");
    s = clickSelect(s, order, "c", { shift: false, ctrl: true });
    expect([...s.ids].sort()).toEqual(["b", "d"]);
    s = clickSelect(s, order, "e", { shift: true, ctrl: true });
    expect([...s.ids].sort()).toEqual(["b", "c", "d", "e"]);
  });

  it("drag-paint covers everything between, in either direction, and can add to a selection", () => {
    expect([...paintSelect(new Set(), order, "d", "b", false).ids].sort()).toEqual(["b", "c", "d"]);
    expect([...paintSelect(new Set(["a"]), order, "c", "d", true).ids].sort()).toEqual(["a", "c", "d"]);
    expect(rangeIds(order, "a", "nope")).toEqual([]);
  });

  it("prune drops what left the list and keeps the same object when nothing changed", () => {
    const s = clickSelect(EMPTY_SELECTION, order, "b", { shift: false, ctrl: false });
    expect(prune(s, order)).toBe(s);
    const p = prune(s, ["a", "c"]);
    expect(p.ids.size).toBe(0);
    expect(p.anchor).toBe("");
  });

  it("recognises one web link and nothing else", () => {
    expect(isWebLink(" https://example.com/a?b=1 ")).toBe(true);
    expect(isWebLink("see https://example.com")).toBe(false);
    expect(isWebLink("javascript:alert(1)")).toBe(false);
    expect(isWebLink("ftp://example.com")).toBe(false);
    expect(isWebLink("")).toBe(false);
  });

  it("titles rows by what they hold", () => {
    expect(itemTitle(item({ text: " first\nsecond " }))).toBe("first");
    expect(itemTitle(item({ kind: InboxKind.InboxLink, url: "https://e.com/x" }))).toBe("https://e.com/x");
    expect(itemTitle(item({ kind: InboxKind.InboxLink, url: "https://e.com/x", text: "A page" }))).toBe("A page");
    expect(itemTitle(item({ kind: InboxKind.InboxFile, path: "C:\\lib\\Inbox\\pic.png" }))).toBe("pic.png");
    expect(itemTitle(item({ kind: InboxKind.InboxVoice, path: "x.webm" }))).toBe("Transcribing…");
    expect(itemTitle(item({ kind: InboxKind.InboxVoice, text: "buy flux" }))).toBe("buy flux");
  });

  it("only accepts the four suggestible destinations", () => {
    expect(asSuggestion("later")).toBe("later");
    expect(asSuggestion("discard")).toBe("");
    expect(asSuggestion("")).toBe("");
  });

  it("says when in a few calm words", () => {
    const now = Date.UTC(2026, 11, 13, 12);
    expect(whenLabel(now - 10_000, now)).toBe("now");
    expect(whenLabel(now - 5 * 60_000, now)).toBe("5 min");
    expect(whenLabel(now - 3 * 3_600_000, now)).toBe("3 h");
    expect(whenLabel(now - 30 * 3_600_000, now)).toBe("yesterday");
  });
});
