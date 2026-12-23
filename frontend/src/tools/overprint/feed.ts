/**
 * Getting a print's plan into the live engine without ever leaving it silent.
 *
 * The engine loads once and is updated after that. A second `load` while the
 * first is still decoding would start a new, stopped mixer under a playing
 * transport, so what counts is whether one has been asked for, not whether it
 * has finished. Playing waits for the newest plan and all its sounds.
 */
import type { SoundPlan } from "@/blocks/live-audio/types";

export interface Fed {
  load(plan: SoundPlan, urlFor: (path: string) => Promise<string>, signal?: AbortSignal, soon?: number): Promise<void>;
  update(plan: SoundPlan, soon?: number): Promise<void>;
}

export class Feed {
  private into: Fed | null = null;
  private last: Promise<void> = Promise.resolve();

  constructor(private readonly urlFor: (path: string) => Promise<string>) {}

  /** Whether this engine has been handed a plan (it may still be decoding). */
  has(engine: Fed | null): boolean {
    return engine !== null && this.into === engine;
  }

  /** `soon` (stopped only): where playing will start, so it can before every sound is in. */
  give(engine: Fed, plan: SoundPlan, soon?: number): Promise<void> {
    const first = this.into !== engine;
    this.into = engine;
    const p = first ? engine.load(plan, this.urlFor, undefined, soon) : engine.update(plan, soon);
    this.last = p.catch(() => {
      // a load that failed has left nothing behind: the next plan loads again
      if (first && this.into === engine) this.into = null;
    });
    return p;
  }

  /** Every plan given so far is in, with its sounds. */
  settled(): Promise<void> {
    return this.last;
  }

  forget(): void {
    this.into = null;
  }
}
