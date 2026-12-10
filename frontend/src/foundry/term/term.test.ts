import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, createUtf8Stream, textToBase64 } from "./bytes";
import { combinePatches, flattenDiff, gutterWidth, parseUnifiedDiff, visibleRange } from "./diff";
import { TermMerge } from "./merge";
import { cacheShare, defaultRun, percent, sortRuns, upsertRun } from "./runs";
import { S1C_LINES } from "./fixtures";
import { filterRows, firstLines, parseTranscript, transcriptToText } from "./transcript";
import type { FoundryRunRecord } from "@/lib/api";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe("bytes", () => {
  it("round-trips base64", () => {
    const b = new Uint8Array([0, 1, 2, 250, 255]);
    expect(Array.from(base64ToBytes(bytesToBase64(b)))).toEqual(Array.from(b));
    expect(base64ToBytes("")).toHaveLength(0);
    expect(base64ToBytes("!!!")).toHaveLength(0);
  });
  it("keeps a UTF-8 character split across chunks whole", () => {
    const bytes = enc("a€b🙂");
    // split inside the euro sign (3 bytes) and the emoji (4 bytes)
    const cuts = [2, 5, 7];
    const stream = createUtf8Stream();
    let text = "";
    let from = 0;
    for (const c of [...cuts, bytes.length]) {
      text += stream.push(base64ToBytes(bytesToBase64(bytes.subarray(from, c))));
      from = c;
    }
    text += stream.flush();
    expect(text).toBe("a€b🙂");
  });
  it("encodes typed text as UTF-8", () => {
    expect(dec(base64ToBytes(textToBase64("é\r")))).toBe("é\r");
  });
});

describe("TermMerge", () => {
  const w = (r: { write: Uint8Array }) => dec(r.write);
  it("writes the backlog then live chunks in order", () => {
    const m = new TermMerge();
    expect(w(m.applyBacklog(0, enc("hello ")))).toBe("hello ");
    expect(w(m.applyLive(6, enc("world")))).toBe("world");
    expect(m.next).toBe(11);
  });
  it("drops duplicates and trims overlaps", () => {
    const m = new TermMerge();
    m.applyBacklog(0, enc("abcdef"));
    expect(w(m.applyLive(0, enc("abc")))).toBe("");
    expect(w(m.applyLive(4, enc("efgh")))).toBe("gh");
    expect(m.next).toBe(8);
  });
  it("holds live chunks that arrive before the backlog", () => {
    const m = new TermMerge();
    expect(w(m.applyLive(5, enc("fgh")))).toBe("");
    expect(m.ready).toBe(false);
    const r = m.applyBacklog(0, enc("abcde"));
    expect(w(r)).toBe("abcdefgh");
    expect(r.gap).toBe(false);
  });
  it("reports a gap and fills it from a re-fetched backlog without duplicates", () => {
    const m = new TermMerge();
    m.applyBacklog(0, enc("abc"));
    const g = m.applyLive(6, enc("ghi"));
    expect(g.gap).toBe(true);
    expect(w(g)).toBe("");
    expect(m.next).toBe(3);
    const r = m.applyBacklog(3, enc("def"));
    expect(w(r)).toBe("defghi");
    expect(r.gap).toBe(false);
    expect(m.next).toBe(9);
  });
  it("accepts a backlog that overlaps what was written", () => {
    const m = new TermMerge();
    m.applyBacklog(0, enc("abc"));
    expect(w(m.applyBacklog(1, enc("bcdef")))).toBe("def");
  });
  it("resets when the backlog was trimmed past what we had", () => {
    const m = new TermMerge();
    m.applyBacklog(0, enc("abc"));
    const r = m.applyBacklog(100, enc("xyz"));
    expect(r.reset).toBe(true);
    expect(w(r)).toBe("xyz");
    expect(m.next).toBe(103);
  });
  it("never repeats or skips bytes across a shuffled delivery", () => {
    const text = "0123456789abcdefghijklmnopqrstuvwxyz";
    const bytes = enc(text);
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 5) chunks.push({ seq: i, b: bytes.subarray(i, i + 5) });
    const order = [2, 0, 1, 1, 4, 3, 7, 5, 6, 6];
    const m = new TermMerge();
    let out = "";
    out += w(m.applyBacklog(0, new Uint8Array(0)));
    for (const i of order) {
      const c = chunks[i]!;
      out += w(m.applyLive(c.seq, c.b));
    }
    expect(out).toBe(text);
  });
});

describe("transcript parsing (spike S1c lines)", () => {
  const rows = parseTranscript(S1C_LINES);
  it("reads init, tools, results and the final result", () => {
    expect(rows.map((r) => r.kind)).toEqual(["init", "tool", "tool", "text", "result"]);
    const init = rows[0]!;
    if (init.kind !== "init") throw new Error("init");
    expect(init.model).toBe("claude-haiku-5-5");
    expect(init.mode).toBe("bypassPermissions");
    expect(init.session).toBe("d757f67d-0ba7-4272-a98e-49f6a1210c47");
  });
  it("pairs a tool call with its result and summarises it", () => {
    const bash = rows[1]!;
    if (bash.kind !== "tool") throw new Error("tool");
    expect(bash.name).toBe("Bash");
    expect(bash.summary.startsWith("cd ")).toBe(true);
    expect(bash.result?.isError).toBe(false);
    expect(bash.result?.text).toContain("calc.py");
  });
  it("marks a hook refusal as denied", () => {
    const edit = rows[2]!;
    if (edit.kind !== "tool") throw new Error("tool");
    expect(edit.name).toBe("Edit");
    expect(edit.summary).toContain("test_calc.py");
    expect(edit.result?.isError).toBe(true);
    expect(edit.result?.denied).toBe(true);
    expect(JSON.parse(edit.input)).toHaveProperty("old_string");
  });
  it("reads the result line", () => {
    const res = rows[4]!;
    if (res.kind !== "result") throw new Error("result");
    expect(res.ok).toBe(true);
    expect(res.costUsd).toBeCloseTo(0.01147315, 8);
    expect(res.outTokens).toBe(1649);
    expect(res.cacheRead).toBe(254685);
    expect(res.turns).toBeGreaterThan(0);
  });
  it("skips blank and malformed lines and unknown types", () => {
    expect(parseTranscript(["", "not json", '{"type":"rate_limit_event"}', "[1]"])).toEqual([]);
  });
  it("filters by text and renders plain text", () => {
    expect(filterRows(rows, "ls -la").map((r) => r.kind)).toEqual(["tool"]);
    expect(filterRows(rows, "").length).toBe(rows.length);
    const t = transcriptToText(rows);
    expect(t).toContain("> Bash");
    expect(t).toContain("# Result (ok");
  });
  it("folds to the first lines", () => {
    expect(firstLines("a\nb\nc\nd\ne", 3)).toEqual({ head: "a\nb\nc", more: 2 });
    expect(firstLines("a\r\nb", 3)).toEqual({ head: "a\nb", more: 0 });
  });
});

describe("diff", () => {
  const patch = [
    "diff --git a/calc.py b/calc.py",
    "index 1a2b3c..4d5e6f 100644",
    "--- a/calc.py",
    "+++ b/calc.py",
    "@@ -1,2 +1,6 @@",
    " def add(a, b):",
    "     return a + b",
    "+",
    "+",
    "+def subtract(a, b):",
    "+    return a - b",
    "@@ -10,3 +14,3 @@ def tail():",
    " x = 1",
    "-y = 2",
    "+y = 3",
    "\\ No newline at end of file",
    "",
  ].join("\n");
  const d = parseUnifiedDiff(patch);
  it("splits head and hunks and counts", () => {
    expect(d.head).toHaveLength(4);
    expect(d.hunks).toHaveLength(2);
    expect(d.adds).toBe(5);
    expect(d.dels).toBe(1);
  });
  it("numbers lines on both sides", () => {
    const h0 = d.hunks[0]!.lines;
    expect(h0[0]).toMatchObject({ kind: "ctx", oldNo: 1, newNo: 1 });
    expect(h0[2]).toMatchObject({ kind: "add", oldNo: null, newNo: 3 });
    const h1 = d.hunks[1]!.lines;
    expect(h1[1]).toMatchObject({ kind: "del", oldNo: 11, newNo: null, text: "y = 2" });
    expect(h1[2]).toMatchObject({ kind: "add", newNo: 15 });
    expect(h1[3]).toMatchObject({ kind: "note" });
  });
  it("flattens for windowed rendering", () => {
    const flat = flattenDiff(d);
    expect(flat).toHaveLength(2 + 6 + 4);
    expect(flat[0]).toMatchObject({ type: "hunk" });
    expect(gutterWidth(d)).toBe(2);
  });
  it("computes the visible window", () => {
    expect(visibleRange(0, 100, 20, 1000, 2)).toEqual({ start: 0, end: 7 });
    expect(visibleRange(2000, 100, 20, 1000, 2)).toEqual({ start: 98, end: 107 });
    expect(visibleRange(99999, 100, 20, 1000, 2).end).toBe(1000);
  });
  it("handles empty and binary patches", () => {
    expect(parseUnifiedDiff("").hunks).toEqual([]);
    expect(combinePatches([{ path: "a.png", patch: "", binary: true }, { path: "b", patch: "x", binary: false }])).toBe("x\n");
  });
});

describe("run helpers", () => {
  const mk = (id: string, status: string, startedAt: number, billing = "plan"): FoundryRunRecord =>
    ({ id, status, startedAt, billing, cost: { usd: 0, planUsd: 0, apiUsd: 0, inTokens: 0, outTokens: 0, cacheRead: 0, cacheWrite: 0, wallMs: 0, runs: 0 } }) as unknown as FoundryRunRecord;
  it("computes the cache-read share", () => {
    expect(cacheShare({ inTokens: 10, cacheRead: 80, cacheWrite: 10 })).toBeCloseTo(0.8);
    expect(percent(0.804)).toBe("80%");
    expect(cacheShare({ inTokens: 0, cacheRead: 0, cacheWrite: 0 })).toBe(0);
  });
  it("sorts newest first with the running run leading and picks the live one", () => {
    const runs = [mk("a", "ok", 1), mk("b", "ok", 3), mk("c", "running", 2)];
    expect(sortRuns(runs).map((r) => r.id)).toEqual(["c", "b", "a"]);
    expect(defaultRun(runs)?.id).toBe("c");
    expect(defaultRun([mk("t", "ok", 9, ""), mk("x", "ok", 5)])?.id).toBe("x");
    expect(defaultRun([])).toBeNull();
  });
  it("upserts by id", () => {
    const a = mk("a", "running", 1);
    const out = upsertRun([a], mk("a", "ok", 1));
    expect(out).toHaveLength(1);
    expect(out[0]?.status).toBe("ok");
    expect(upsertRun(out, mk("b", "ok", 2))).toHaveLength(2);
  });
});
