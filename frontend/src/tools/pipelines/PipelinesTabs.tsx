import { SegmentedControl } from "@/components";
import { isRunActive, useNeedsYou, usePipelines, useRunList } from "@/state/pipelines";

/** The "Pipelines | Runs" switch (in the page header, or at the left of the editor header in Graph mode). */
export function PipelinesTabs() {
  const tab = usePipelines((s) => s.tab);
  const setTab = usePipelines((s) => s.setTab);
  const runs = useRunList();
  const active = runs.filter(isRunActive).length;
  const needs = useNeedsYou().length;
  return (
    <SegmentedControl
      size="sm"
      aria-label="Pipelines, runs or what needs you"
      value={tab}
      onChange={(v) => setTab(v)}
      options={[
        { value: "pipelines", label: "Edit", tip: "Your saved recipes and the editor for the selected one" },
        {
          value: "runs",
          label: active > 0 ? `Runs (${active})` : "Runs",
          tip: active > 0 ? `${active} run${active === 1 ? " is" : "s are"} in progress; see every run and what it made` : "See every run of your pipelines and what it made",
        },
        {
          value: "needs",
          label: needs > 0 ? `Needs you (${needs})` : "Needs you",
          tip:
            needs > 0
              ? `${needs} step${needs === 1 ? " is" : "s are"} holding for you: checks, steps you do yourself, and problems a tool couldn't solve`
              : "Steps that hold a run for you show up here; nothing is waiting now",
        },
      ]}
    />
  );
}
