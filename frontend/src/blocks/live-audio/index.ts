/** The live-audio engine. CONTRACT STUB: package A1 implements both functions. */
import type { LiveEngine, SoundPlan, SoundRender } from "./types";

export type * from "./types";

/** One engine per window; tools share it through `acquire`-style callers of their own. */
export function createLiveEngine(): Promise<LiveEngine> {
  return Promise.reject(new Error("The live engine isn't built yet"));
}

/** Renders a plan in a worker, faster than real time where the machine allows. */
export function renderSound(_plan: SoundPlan, _urlFor: (path: string) => Promise<string>, _opts?: { onProgress?: (p: number) => void; signal?: AbortSignal }): Promise<SoundRender> {
  return Promise.reject(new Error("The live engine isn't built yet"));
}
