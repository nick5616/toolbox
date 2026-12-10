/** Runs a Foundry service call and toasts a failure (the message and its hint). Resolves undefined on failure. */
import { toast } from "@/components/toast";
import { toAppError } from "@/lib/errors";

export async function act<T>(what: string, run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run();
  } catch (e) {
    const err = toAppError(e);
    toast({ tone: "danger", title: what, description: err.hint ? `${err.message} ${err.hint}` : err.message, duration: 8000 });
    return undefined;
  }
}

/** The last path segment (folder name) of a path, for showing "your repos" without the full path. */
export function baseName(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

/** "15:00" for a Unix-ms time (the user's locale, 24 h when the locale uses it). */
export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
