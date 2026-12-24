/** The planner's three ways on (modules/horizon/plan.go), with its lists never null. */
import { HorizonService } from "@/lib/api";
import { normBlock, normPath, type Block, type Doc, type Path } from "../model";

export interface Branch {
  path: Path;
  /** The four bars before the split, as they should be heard. */
  context: Block[];
  /** Where to start hearing it. */
  from: number;
}

type Raw = Awaited<ReturnType<typeof HorizonService.Forks>>;

const norm = (list: Raw): Branch[] => (list ?? []).map((b) => ({ path: normPath(b.path), context: (b.context ?? []).map(normBlock), from: b.from }));

const made = new WeakMap<Doc, Map<string, Promise<Branch[]>>>();

/** The same question of the same piece is made once: asked ahead, answered at once. */
export function forks(d: Doc, atBar: number, seed: number): Promise<Branch[]> {
  const by = made.get(d) ?? new Map<string, Promise<Branch[]>>();
  made.set(d, by);
  const key = `${atBar}/${seed}`;
  let got = by.get(key);
  if (!got) {
    got = Promise.resolve(HorizonService.Forks(d, atBar, seed)).then(norm);
    by.set(key, got);
    got.catch(() => by.delete(key));
  }
  return got;
}

export const endings = async (d: Doc, atBar: number, seed: number): Promise<Branch[]> => norm(await HorizonService.ThreeFromHere(d, atBar, seed));
