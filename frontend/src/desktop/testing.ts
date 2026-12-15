/** Fixtures shared by the W2 tests (taskbar, Start, Activity, shortcuts). Test-only. */
import { Category, ErrorCode, JobStatus, ModuleStatus, type Descriptor, type Job } from "@/lib/api";
import { useJobs, normalizeJob } from "@/state/jobs";
import { useModules } from "@/state/modules";
import { useDesktop } from "./store";
import { usePrefs } from "./prefs";
import { useUI } from "@/state/ui";

export function descriptor(id: string, name: string, extra: Partial<Descriptor> = {}): Descriptor {
  return {
    id, name, tagline: "", description: "", icon: "box", category: Category.$zero, status: ModuleStatus.StatusReady,
    accepts: { extensions: null, urls: false, any: false }, requires: null, recommends: null, outputSubdir: "", order: 1,
    hidden: false, jobLess: false, maxInputs: 0, base: "", parts: null,
    ...extra,
  };
}

export function setModules(list: Descriptor[]): void {
  useModules.getState().setAll(list);
}

export function job(id: string, moduleId: string, status: JobStatus, progress = 0, extra: Partial<Job> = {}): Job {
  return {
    id, moduleId, title: id, status, progress, message: "", inputs: null, optionsJson: "{}",
    errorCode: ErrorCode.$zero, error: "", errorHint: "", attempt: 1, cancelRequested: false,
    createdAt: 1, startedAt: 0, finishedAt: 0, outputs: null, resultJson: "", pipelineRunId: "", pipelineStepId: "",
    ...extra,
  } as Job;
}

export function setJobs(jobs: Job[]): void {
  useJobs.setState({ byId: Object.fromEntries(jobs.map((j) => [j.id, normalizeJob(j)])) });
}

const initialDesktop = useDesktop.getState();

/** A clean desktop store (1600 × 900) and clean prefs/UI flags. */
export function resetDesktop(pins: string[] = []): void {
  useDesktop.setState({ ...initialDesktop, windows: {}, order: [], focused: null, seq: 0, showingDesktop: null, lastFrames: {} }, true);
  useDesktop.getState().setArea({ w: 1600, h: 900 }, { w: 1600, h: 944 });
  usePrefs.setState({ pins, shortcuts: [], autoHide: "never", reduceMotion: false });
  useUI.setState({ paletteOpen: false, trayOpen: false, shortcutsOpen: false, seenFailed: [], recentTools: [], collapsedGroups: [], comingSoonOpen: false, view: "desktop" });
  setJobs([]);
  // A session an earlier test saved would be restored over this test's windows by a mounted DesktopShell.
  if (typeof localStorage !== "undefined") localStorage.removeItem("toolbox.desktop");
}
