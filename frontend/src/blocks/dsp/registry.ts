/**
 * Every DSP device (Phase 29). A device is `blocks/dsp/<id>/dsp.ts` with a
 * default-exported DspDef; adding the folder registers it, in the worklet, the
 * render worker and the page alike. Devices import only from `live-audio/types`
 * and `dsp/lib`.
 */
import type { DspDef } from "../live-audio/types";

const files = import.meta.glob<{ default: DspDef }>("./*/dsp.ts", { eager: true });

export const DEVICES: ReadonlyMap<string, DspDef> = new Map(
  Object.values(files)
    .map((m) => m.default)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((d) => [d.id, d] as const),
);

export function device(id: string): DspDef | undefined {
  return DEVICES.get(id);
}
