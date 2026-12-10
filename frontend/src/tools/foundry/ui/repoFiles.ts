/**
 * Open / reveal a file of a project repo. FoundryService has no binding for it
 * yet (LibraryService.RevealPath refuses anything outside the library and the
 * support dir), so both actions try RevealPath and, when it refuses, copy the
 * absolute path and say so. When Go gains FoundryService.OpenFile/RevealFile,
 * only this file changes.
 */
import { toast } from "@/components";
import { LibraryService } from "@/lib/api";
import { copyText } from "@/lib/copy";

/** repo + "/" + rel, with one separator whichever the repo path uses. */
export function absoluteRepoPath(repo: string, rel: string): string {
  const sep = repo.includes("\\") && !repo.includes("/") ? "\\" : "/";
  const base = repo.replace(/[\\/]+$/, "");
  const tail = rel.replace(/^[\\/]+/, "").replace(/[\\/]/g, sep);
  return `${base}${sep}${tail}`;
}

async function viaFileManager(abs: string): Promise<boolean> {
  try {
    await LibraryService.RevealPath(abs);
    return true;
  } catch {
    return false;
  }
}

export async function revealRepoFile(abs: string): Promise<void> {
  if (await viaFileManager(abs)) return;
  await copyText(abs, { quiet: true });
  toast({ title: "Copied the file's path", description: "Foundry can't open the folder of a repo file yet.", tone: "neutral" });
}

export async function openRepoFile(abs: string): Promise<void> {
  // The file manager is the closest thing available: it selects the file, and a double click opens it.
  if (await viaFileManager(abs)) return;
  await copyText(abs, { quiet: true });
  toast({ title: "Copied the file's path", description: "Foundry can't open a repo file in its app yet.", tone: "neutral" });
}
