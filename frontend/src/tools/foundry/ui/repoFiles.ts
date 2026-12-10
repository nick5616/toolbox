/**
 * Open / reveal a file of a project repo (FoundryService checks it stays
 * inside the project).
 */
import { toast } from "@/components";
import { FoundryService } from "@/lib/api";
import { toAppError } from "@/lib/errors";

/** repo + "/" + rel, with one separator whichever the repo path uses. */
export function absoluteRepoPath(repo: string, rel: string): string {
  const sep = repo.includes("\\") && !repo.includes("/") ? "\\" : "/";
  const base = repo.replace(/[\\/]+$/, "");
  const tail = rel.replace(/^[\\/]+/, "").replace(/[\\/]/g, sep);
  return `${base}${sep}${tail}`;
}

async function run(what: string, f: () => Promise<void>): Promise<void> {
  try {
    await f();
  } catch (e) {
    toast({ title: `Couldn't ${what}`, description: toAppError(e).message, tone: "danger" });
  }
}

export function revealRepoFile(projectId: string, rel: string): Promise<void> {
  return run("show the file", () => FoundryService.RevealRepoFile(projectId, rel));
}

export function openRepoFile(projectId: string, rel: string): Promise<void> {
  return run("open the file", () => FoundryService.OpenRepoFile(projectId, rel));
}
