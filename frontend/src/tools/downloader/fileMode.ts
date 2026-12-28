// File mode helpers (docs/specs/crate.md §5). Mirrors modules/downloader/file.go
// (ParseChecksum, FileResult). Keep in sync.

export const HTTPS_ONLY_MESSAGE = "Only secure https links";
export const CHECKSUM_MESSAGE = "Use the 64 hex characters of a SHA-256";

/** Extensions that are files, not media a site player would stream. */
export const FILE_EXTENSIONS = [
  "zip", "rar", "7z", "exe", "msi", "pdf", "dmg", "iso", "tar", "gz", "xz", "bz2", "zst", "deb", "rpm", "apk", "pkg", "img", "bin",
] as const;

/** True when the link's path ends in a known non-media file extension. */
export function suggestsFileMode(raw: string): boolean {
  let path: string;
  try {
    path = new URL(raw).pathname;
  } catch {
    return false;
  }
  const last = path.split("/").pop() ?? "";
  const dot = last.lastIndexOf(".");
  if (dot < 0) return false;
  const ext = decodeURIComponent(last.slice(dot + 1)).toLowerCase();
  return (FILE_EXTENSIONS as readonly string[]).includes(ext);
}

/** Normalises "<64 hex>" or "sha256:<64 hex>" to lowercase hex; "" is valid (empty). null when invalid. */
export function normalizeChecksum(s: string): string | null {
  let v = s.trim();
  if (v === "") return "";
  if (/^sha256:/i.test(v)) v = v.slice(7).trim();
  return /^[0-9a-fA-F]{64}$/.test(v) ? v.toLowerCase() : null;
}

/** Error text for the checksum field, or undefined when it is fine or empty. */
export function checksumError(s: string): string | undefined {
  return normalizeChecksum(s) === null ? CHECKSUM_MESSAGE : undefined;
}

/** The job result of a file-mode download (Go: FileResult). */
export interface FileResult {
  url: string;
  file: string;
  bytes: number;
  sha256: string;
  kind: string;
  program: boolean;
  extMismatch: boolean;
}

export function parseFileResult(json: string | undefined | null): FileResult | null {
  if (!json) return null;
  try {
    const r = JSON.parse(json) as Partial<FileResult>;
    if (typeof r !== "object" || r === null || typeof r.sha256 !== "string" || typeof r.file !== "string") return null;
    return {
      url: typeof r.url === "string" ? r.url : "",
      file: r.file,
      bytes: typeof r.bytes === "number" ? r.bytes : 0,
      sha256: r.sha256,
      kind: typeof r.kind === "string" ? r.kind : "other",
      program: r.program === true,
      extMismatch: r.extMismatch === true,
    };
  } catch {
    return null;
  }
}

export const PROGRAM_WARNING = "This is a program. Scan it (right-click → Scan with Microsoft Defender on Windows) before you run it.";

function extOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot) : "";
}

/** The lines shown under a finished file: the program warning and the extension mismatch. */
export function fileResultNotes(r: FileResult): string[] {
  const notes: string[] = [];
  if (r.program) notes.push(PROGRAM_WARNING);
  if (r.extMismatch) notes.push(`Named ${extOf(r.file)} but it is a ${r.kind}`);
  return notes;
}
