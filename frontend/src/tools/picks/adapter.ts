/**
 * The narrow engine behind one small interface. Wave 0 builds the questions
 * locally from the pure functions in logic.ts (mirroring modules/picks/narrow.go),
 * so the UI works without round trips and the document stays the one source of
 * truth. When the bindings carry `PicksService.NextPair/Choose/Undo`, switch
 * `USE_SERVER` to true: the server variant sends the saved document's decisions
 * through the service and adopts what it answers.
 *
 * Server contract (SPEC §4.4):
 *   NextPair(id) -> {a, b, ok}
 *   Choose(id, a, b, winner) -> PicksDoc   (loser becomes "not-this", round appended)
 *   Undo(id) -> PicksDoc                    (pops the last round)
 */
import { PicksService, type PicksDoc } from "@/lib/api";
import { adoptDecisions, choose, nextPair, normalizeDoc, undo, type Doc, type Pair } from "./logic";

export interface NarrowEngine {
  nextPair(id: string, doc: Doc): Promise<Pair>;
  choose(id: string, doc: Doc, a: number, b: number, winner: number): Promise<Doc>;
  undo(id: string, doc: Doc): Promise<Doc>;
}

export const localEngine: NarrowEngine = {
  nextPair: (_id, doc) => Promise.resolve(nextPair(doc)),
  choose: (_id, doc, a, b, winner) => Promise.resolve(choose(doc, a, b, winner, Date.now())),
  undo: (_id, doc) => Promise.resolve(undo(doc)),
};

/** What the backend builder adds to PicksService (not in the generated bindings yet). */
interface ServerNarrow {
  NextPair(id: string): Promise<Pair>;
  Choose(id: string, a: number, b: number, winner: number): Promise<PicksDoc>;
  Undo(id: string): Promise<PicksDoc>;
}

const server = (): ServerNarrow => PicksService as unknown as ServerNarrow;

export const serverEngine: NarrowEngine = {
  nextPair: (id) => server().NextPair(id),
  choose: async (id, doc, a, b, winner) => adoptDecisions(doc, normalizeDoc(await server().Choose(id, a, b, winner))),
  undo: async (id, doc) => adoptDecisions(doc, normalizeDoc(await server().Undo(id))),
};

/** The one switch. */
export const USE_SERVER = false;

let override: NarrowEngine | null = null;
/** Tests. */
export function setEngineForTest(e: NarrowEngine | null): void {
  override = e;
}

export function engine(): NarrowEngine {
  return override ?? (USE_SERVER ? serverEngine : localEngine);
}
