/** Twists and sauces she named, for any print. Go keeps them (modules/overprint/keep.go). */
import { create } from "zustand";
import type { Kept as RawKept } from "@bindings/modules/overprint/models";
import { toast } from "@/components";
import { OverprintService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import type { Brilliance, Sauce, Twist } from "./model";

export interface Kept {
  id: string;
  name: string;
  kind: "twists" | "twist" | "sauce" | "brilliance";
  twists?: Twist[];
  sauce?: Sauce | null;
  brilliance?: Brilliance | null;
}

export const useKept = create<{ list: Kept[] }>(() => ({ list: [] }));
const toastError = (e: unknown, what: string) => toast({ title: `${what}: ${toAppError(e).message}`, description: toAppError(e).hint, tone: "danger" });
const put = (list: RawKept[] | null) => useKept.setState({ list: (list ?? []) as unknown as Kept[] });

let asked = false;
export async function loadKept(): Promise<void> {
  if (asked) return;
  asked = true;
  try {
    put(await OverprintService.Kept());
  } catch (e) {
    toastError(e, "Couldn't read what you saved");
  }
}

export async function keep(k: Omit<Kept, "id"> & { id?: string }): Promise<boolean> {
  try {
    put(await OverprintService.Keep({ id: "", ...k } as unknown as RawKept));
    return true;
  } catch (e) {
    toastError(e, "Couldn't save that");
    return false;
  }
}

export async function unkeep(k: Kept): Promise<void> {
  try {
    put(await OverprintService.Unkeep(k.id));
    toast({ title: `“${k.name}” is off the list`, action: { label: "Undo", onClick: () => void keep(k) } });
  } catch (e) {
    toastError(e, "Couldn't take that off");
  }
}

/**
 * Saved twists as they go on a print of this many bars. Bars moved by hand come
 * along; a stretch that starts after this print has ended doesn't.
 */
export function fitted(twists: readonly Twist[], bars: number): Twist[] {
  return twists.map((t) => {
    const set = { ...(t.set ?? {}) } as Record<string, number>;
    if ((set.from ?? 0) >= bars) {
      delete set.from;
      delete set.to;
    } else if ((set.to ?? 0) > bars) set.to = bars;
    return { ...t, off: false, set };
  });
}

/** Whether two sets of twists sound the same; seeds and order in a dial's record don't count. */
export function sameTwists(a: readonly Twist[], b: readonly Twist[]): boolean {
  const text = (list: readonly Twist[]) =>
    JSON.stringify(
      list
        .filter((t) => !t.off)
        .map((t) => [t.id, t.amount, Object.entries(t.set ?? {}).sort(([x], [y]) => (x < y ? -1 : 1))])
        .sort((x, y) => (String(x[0]) < String(y[0]) ? -1 : 1)),
    );
  return text(a) === text(b);
}
