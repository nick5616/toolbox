import { OutsideService, type Job } from "@/lib/api";
import type { OptionValues } from "@/blocks/outside-options";

/** Queues jobs of the outside tool `tool` (its manifest id) over inputs with options (option id → value). */
export function enqueueOutside(tool: string, inputs: string[], options: OptionValues): Promise<Job[] | null> {
  return OutsideService.Enqueue(tool, inputs, { ...options });
}
