import { CrateAction, CrateDest, CratePackFormat, type CrateOptions } from "@/lib/api";

/** Mirrors Go's DefaultOptions() (modules/crate/types.go). */
export const DEFAULT_CRATE_OPTIONS: CrateOptions = {
  action: CrateAction.ActionExtract,
  dest: CrateDest.DestLibrary,
  folder: "",
  ownFolder: true,
  entries: [],
  passwordRef: "",
  packFormat: CratePackFormat.PackZip,
  packName: "",
};

export const ACTION_CHOICES = [
  { value: CrateAction.ActionExtract, label: "Unpack archives" },
  { value: CrateAction.ActionTest, label: "Test archives" },
  { value: CrateAction.ActionPack, label: "Make an archive" },
] as const;

export const DEST_CHOICES = [
  { value: CrateDest.DestLibrary, label: "In your library (Unpacked)" },
  { value: CrateDest.DestBeside, label: "Next to the archive" },
  { value: CrateDest.DestFolder, label: "In a folder I choose" },
] as const;

export const PACK_FORMAT_CHOICES = [
  { value: CratePackFormat.PackZip, label: "zip" },
  { value: CratePackFormat.PackTarGz, label: "tar.gz" },
] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => allowed.find((a) => a === v) ?? d;

/** Sanitises saved or step options over the defaults. */
export function sanitizeCrateOptions(raw: unknown, d: CrateOptions = DEFAULT_CRATE_OPTIONS): CrateOptions {
  const r = isObj(raw) ? raw : {};
  return {
    action: pick(r.action, ACTION_CHOICES.map((c) => c.value), d.action),
    dest: pick(r.dest, DEST_CHOICES.map((c) => c.value), d.dest),
    folder: typeof r.folder === "string" ? r.folder : d.folder,
    ownFolder: typeof r.ownFolder === "boolean" ? r.ownFolder : d.ownFolder,
    entries: Array.isArray(r.entries) ? r.entries.filter((e): e is string => typeof e === "string") : [],
    passwordRef: typeof r.passwordRef === "string" ? r.passwordRef : "",
    packFormat: pick(r.packFormat, PACK_FORMAT_CHOICES.map((c) => c.value), d.packFormat),
    packName: typeof r.packName === "string" ? r.packName : d.packName,
  };
}

/** "RAR", "ZIP", "7z", "tar.gz" … for a Listing.format. */
export function formatLabel(format: string): string {
  return format === "rar" || format === "zip" ? format.toUpperCase() : format;
}

/** Is this the AppError of a missing or wrong archive password? Returns which, or "". */
export function passwordProblem(err: { fields?: Record<string, string> }): "needed" | "wrong" | "" {
  const f = err.fields?.password;
  return f === "needed" || f === "wrong" ? f : "";
}

export const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** Archive extensions Crate opens (lowercase, with the dot): the same list as Go's `Extensions`. */
export const ARCHIVE_EXTENSIONS = [".rar", ".zip", ".7z", ".tar", ".tgz", ".gz", ".tbz", ".tbz2", ".bz2", ".txz", ".xz", ".tzst", ".zst", ".001"] as const;
