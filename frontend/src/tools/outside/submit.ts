import { OutsideService, type Job } from "@/lib/api";
import type { OptionValues } from "@/blocks/outside-options";

/**
 * How a job for an outside tool is queued. The app has no generic "submit a
 * job for module X" binding, so the view calls `OutsideService.Enqueue(id,
 * inputs, options)` (options: option id → value). That method is owned by the
 * Go side (W2) and arrives with the next bindings regeneration; until then
 * this reports a clear error instead of failing at import time. Everything
 * that depends on the signature lives in this file.
 */
type EnqueueFn = (tool: string, inputs: string[], options: OptionValues) => Promise<Job[] | null>;

export function enqueueOutside(tool: string, inputs: string[], options: OptionValues): Promise<Job[] | null> {
  const fn = (OutsideService as unknown as { Enqueue?: EnqueueFn }).Enqueue;
  if (!fn) return Promise.reject(new Error("This build can't queue outside tool jobs yet"));
  return fn(tool, inputs, options);
}
