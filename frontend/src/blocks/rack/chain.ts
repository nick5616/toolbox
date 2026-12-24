/** A chain of devices on one sound: what Overprint keeps per track and Horizon per part. */
import { DEVICES } from "@/blocks/dsp/registry";

export interface Fx {
  id: string;
  device: string;
  off: boolean;
  /** Real values by parameter id; missing = default. */
  params: Record<string, number>;
}

export interface Choice {
  label: string;
  run(): void;
}

let count = 0;
export const newFxId = (): string => `fx${Date.now().toString(36)}${count++}`;

/** Every device, by name, as something to add at the end of a chain. */
export function deviceChoices(add: (fx: Fx) => void): Choice[] {
  return [...DEVICES.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => ({ label: d.name, run: () => add({ id: newFxId(), device: d.id, off: false, params: {} }) }));
}

/** The same devices and settings for another sound, under IDs of their own. */
export const copyOfChain = (chain: readonly Fx[]): Fx[] => chain.map((x) => ({ ...x, id: newFxId(), params: { ...x.params } }));
