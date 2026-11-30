// Test fixtures for outside tools (Phase 24): a sample manifest's options and the descriptor the app
// would list for it. Used by the view, step editor, form and "every tool" tests.
import { Category, ModuleStatus, type Descriptor, type OutsideInfo, type OutsideOption } from "@/lib/api";

const base = { help: "", defaultNum: 0, defaultText: "", defaultBool: false, min: null, max: null, step: null, choices: null, primary: false } as const;

export const SAMPLE_OPTIONS: OutsideOption[] = [
  { ...base, id: "workers", label: "Videos at once", type: "number", help: "More is faster but needs more memory", defaultNum: 1, min: 1, max: 8, step: 1, primary: true },
  {
    ...base,
    id: "subtitles",
    label: "Subtitles",
    type: "choice",
    defaultText: "off",
    choices: [
      { value: "off", label: "None" },
      { value: "srt", label: "Subtitle file" },
      { value: "burn", label: "Burned in" },
    ],
  },
  { ...base, id: "moments", label: "Funny moments", type: "bool", defaultBool: true },
  { ...base, id: "note", label: "Note", type: "text", defaultText: "" },
  {
    ...base,
    id: "quality",
    label: "Quality",
    type: "choice",
    defaultText: "b",
    choices: ["a", "b", "c", "d", "e"].map((v) => ({ value: v, label: `Level ${v}` })),
  },
];

export function sampleInfo(over: Partial<OutsideInfo> = {}): OutsideInfo {
  return { tool: "sample", kind: "protocol", options: SAMPLE_OPTIONS, canLaunch: true, dir: "/tools/sample", status: "ready", message: "", hint: "", ...over };
}

/** The descriptor of the sample outside tool, module id `ext-sample`. */
export function sampleModule(over: Partial<OutsideInfo> = {}, name = "Sample"): Descriptor {
  return {
    id: "ext-sample",
    name,
    tagline: "A sample outside tool",
    description: "",
    icon: "crosshair",
    category: Category.CategoryMedia,
    status: ModuleStatus.StatusReady,
    accepts: { extensions: [".mp4"], urls: false, any: false },
    requires: null,
    recommends: null,
    outputSubdir: "Sample",
    order: 500,
    hidden: false,
    jobLess: false,
    maxInputs: 0,
    outside: sampleInfo(over),
  } as unknown as Descriptor;
}
