// What a Crate job leaves in `Job.resultJson` (modules/crate/types.go: ExtractResult, TestResult).
// The Wails bindings only carry types that appear in a service signature, so these two are written
// here and parsed defensively.

export interface ExtractResult {
  archive: string;
  /** Where the files went. */
  folder: string;
  files: number;
  bytes: number;
  /** Entries not unpacked, as "path: reason". */
  skipped: string[];
  /** Names changed to be valid on this OS, as "from → to". */
  renamed: string[];
}

export interface TestResult {
  archive: string;
  ok: boolean;
  files: number;
  /** Entries that failed, as "path: reason". */
  bad: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function parseExtractResult(json: string): ExtractResult | null {
  try {
    const r: unknown = JSON.parse(json);
    if (!isObj(r) || typeof r.folder !== "string") return null;
    return {
      archive: typeof r.archive === "string" ? r.archive : "",
      folder: r.folder,
      files: typeof r.files === "number" ? r.files : 0,
      bytes: typeof r.bytes === "number" ? r.bytes : 0,
      skipped: strings(r.skipped),
      renamed: strings(r.renamed),
    };
  } catch {
    return null;
  }
}

export function parseTestResult(json: string): TestResult | null {
  try {
    const r: unknown = JSON.parse(json);
    if (!isObj(r) || typeof r.ok !== "boolean") return null;
    return { archive: typeof r.archive === "string" ? r.archive : "", ok: r.ok, files: typeof r.files === "number" ? r.files : 0, bad: strings(r.bad) };
  } catch {
    return null;
  }
}
