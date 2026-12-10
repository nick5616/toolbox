import { describe, expect, it } from "vitest";
import { normalizeLang, tokenize, type TokKind } from "./tokenize";

const kinds = (code: string, lang: string, k: TokKind) => tokenize(code, lang).filter((t) => t.k === k).map((t) => t.v);

describe("tokenize", () => {
  it("round-trips every language", () => {
    const samples: Record<string, string> = {
      go: 'package main\n\n// hi\nfunc main() {\n\tfmt.Println("a", 42, `raw\nstr`)\n}\n',
      ts: "const a: number = 0x1f; /* c */ let s = `t ${x}`; // end\n'unterminated",
      py: 'def f(x):\n    """doc\n    string"""\n    return x # c\n',
      json: '{"a": [1, 2.5e3, true, null], "b": "x"}',
      sh: 'if [ -f "$HOME/x" ]; then echo ${A} # c\nfi',
      powershell: "# c\nfunction Get-X { param($a) $true }\n<# block #>",
      css: "a { color: #fff; margin: 0 -2px; width: calc(100% - 1.5rem); } /* c */ @media (x) {}",
      md: "# Head\n\n- a `b` **c** [d](e)\n\n```\n# not\n```\n",
      diff: "--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n same",
    };
    for (const [lang, code] of Object.entries(samples)) expect(tokenize(code, lang).map((t) => t.v).join("")).toBe(code);
  });

  it("finds keywords, strings, comments and numbers in Go", () => {
    const code = 'func main() {\n\t// say hi\n\tx := "hi" + 42\n}';
    expect(kinds(code, "go", "kw")).toEqual(["func"]);
    expect(kinds(code, "go", "str")).toEqual(['"hi"']);
    expect(kinds(code, "go", "com")).toEqual(["// say hi"]);
    expect(kinds(code, "go", "num")).toEqual(["42"]);
  });

  it("treats tsx and js as TypeScript", () => {
    expect(kinds("const x = 'a'", "tsx", "kw")).toEqual(["const"]);
    expect(kinds("const x = 'a'", "js", "str")).toEqual(["'a'"]);
    expect(normalizeLang("TypeScript")).toBe("ts");
    expect(normalizeLang("bash")).toBe("sh");
    expect(normalizeLang("nope")).toBe("");
  });

  it("marks JSON keys apart from values", () => {
    expect(kinds('{"a": "b", "c": 1}', "json", "key")).toEqual(['"a"', '"c"']);
    expect(kinds('{"a": "b"}', "json", "str")).toEqual(['"b"']);
    expect(kinds("[true, null]", "json", "kw")).toEqual(["true", "null"]);
  });

  it("handles python triple quotes and hash comments", () => {
    const code = '"""doc\nmore"""\nx = 1 # note';
    expect(kinds(code, "py", "str")).toEqual(['"""doc\nmore"""']);
    expect(kinds(code, "py", "com")).toEqual(["# note"]);
  });

  it("shell comments need a word start; variables are marked", () => {
    expect(kinds("echo a#b # real", "sh", "com")).toEqual(["# real"]);
    expect(kinds("echo $HOME ${X}", "sh", "var")).toEqual(["$HOME", "${X}"]);
  });

  it("colours diff lines", () => {
    const t = tokenize("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-gone\n+new\n ctx", "diff");
    expect(t.find((x) => x.k === "add")?.v).toBe("+new\n");
    expect(t.find((x) => x.k === "del")?.v).toBe("-gone\n");
    expect(t.find((x) => x.k === "hunk")?.v).toBe("@@ -1 +1 @@\n");
  });

  it("returns unknown languages and empty code as plain", () => {
    expect(tokenize("a b", "klingon")).toEqual([{ k: "plain", v: "a b" }]);
    expect(tokenize("", "go")).toEqual([]);
  });

  it("does not hang on odd input", () => {
    const t = performance.now();
    tokenize('"' + "\\".repeat(50_000), "ts");
    tokenize("/*" + "a".repeat(100_000), "go");
    expect(performance.now() - t).toBeLessThan(1000);
  });
});
