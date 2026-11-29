import { useEffect } from "react";
import { toast } from "@/components";
import { WaitKind } from "@/lib/api";
import { useModules } from "@/state/modules";
import { usePipelines, waitingCells, type WaitingCell } from "@/state/pipelines";
import { useUI } from "@/state/ui";

// --- pipelines ---
// Toasts "<run> needs you" when a cell starts waiting for the person. Only
// transitions seen live count: whatever is waiting once the runs have loaded
// is recorded silently.

export const waitKey = (w: WaitingCell): string => `${w.run.id}:${w.item.index}:${w.step.id}:${w.kind}`;

/** Opens Pipelines on the "Needs you" tab. */
export function showNeedsYou(): void {
  usePipelines.getState().setTab("needs");
  useUI.getState().navigate("pipelines");
}

function notify(w: WaitingCell): void {
  const manual = w.kind === WaitKind.WaitManual && !w.cell.error;
  const tool = useModules.getState().byId[w.step.type]?.name ?? w.step.type;
  const action = manual
    ? {
        label: `Open ${tool}`,
        onClick: () => useUI.getState().handOff({ moduleId: w.step.type, inputs: w.cell.inputs.map((f) => f.path) }),
      }
    : w.kind === WaitKind.WaitYou
      ? { label: `Open ${tool}`, onClick: () => useUI.getState().navigate(w.step.type) }
      : { label: w.kind === WaitKind.WaitCheck ? "Check files" : "Decide", onClick: showNeedsYou };
  const description =
    w.kind === WaitKind.WaitProblem
      ? `${w.step.label || tool} stopped: ${w.cell.error}`
      : w.kind === WaitKind.WaitYou
        ? w.cell.message || tool
        : w.step.label || (manual ? tool : "Check files");
  toast({
    tone: w.kind === WaitKind.WaitProblem ? "danger" : undefined,
    title: `${w.run.name} needs you`,
    description,
    action,
    duration: typeof document !== "undefined" && document.hasFocus() ? 8000 : 0,
  });
}

/** Several steps started waiting at once (a run's files hit the same problem): one toast. */
function notifyMany(ws: readonly WaitingCell[]): void {
  const runs = [...new Set(ws.map((w) => w.run.name))];
  toast({
    tone: ws.some((w) => w.kind === WaitKind.WaitProblem) ? "danger" : undefined,
    title: `${ws.length} steps need you`,
    description: runs.length === 1 ? runs[0] : `${runs.slice(0, 2).join(", ")}${runs.length > 2 ? ` and ${runs.length - 2} more` : ""}`,
    action: { label: "Show", onClick: showNeedsYou },
    duration: typeof document !== "undefined" && document.hasFocus() ? 8000 : 0,
  });
}

export function usePipelineNotices(): void {
  useEffect(() => {
    let known = new Set<string>();
    let primed = false;
    let lastRuns = usePipelines.getState().runs;

    const check = () => {
      const s = usePipelines.getState();
      const cells = waitingCells(s.runs);
      const keys = new Set(cells.map(waitKey));
      if (primed) {
        const fresh = cells.filter((w) => !known.has(waitKey(w)));
        // Nothing to say when the Needs you tab is already on screen.
        const ui = useUI.getState();
        if (fresh.length > 0 && !(ui.view === "pipelines" && s.tab === "needs")) {
          if (fresh.length === 1 && fresh[0]) notify(fresh[0]);
          else notifyMany(fresh);
        }
      }
      known = keys;
      if (s.loaded) primed = true;
    };
    check();

    return usePipelines.subscribe((s) => {
      if (s.runs === lastRuns && primed) return;
      lastRuns = s.runs;
      check();
    });
  }, []);
}
// --- end pipelines ---
