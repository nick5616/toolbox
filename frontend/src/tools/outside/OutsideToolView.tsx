import { useCallback, useEffect, useMemo, useState } from "react";
import { Banner, Button, MenuButton, Section, ToolHeader, toast, type MenuItem } from "@/components";
import { OutsideOptionsForm, defaultsOf, optionList, optionsSummary, sanitizeValues, openSettingsOutside, type OptionValues } from "@/blocks/outside-options";
import { JobStatus, OutsideService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import type { ToolViewProps } from "@/lib/toolActions";
import { useModule } from "@/state/modules";
import { EmptyLine, FileToolLayout, RecentResults, ResultRow, TextActions, runLabel, submitJobs, summarize, useFileInputs, useModuleOptions, useToolJobs } from "@/tools/_kit";
import { parseOutsideResult } from "./result";
import { ResultsTable, type KnownFile } from "./ResultsTable";
import { enqueueOutside } from "./submit";
import styles from "./OutsideToolView.module.css";

const MAX_OUTPUT_ROWS = 6;

// Statuses of core.OutsideInfo.
const NOT_SET_UP = "not-set-up";
const NEEDS_APPROVAL = "needs-approval";
const DISABLED = "disabled";

function fail(e: unknown): void {
  const err = toAppError(e);
  toast({ title: err.message, description: err.hint, tone: "danger" });
}

/**
 * The generic view of an outside tool (Phase 24, SPEC §5.4): the kit's file
 * tool layout with options from the tool's manifest, a banner when the tool
 * isn't set up or approved, and the run's summary, table and files.
 */
export default function OutsideToolView({ moduleId }: ToolViewProps) {
  const mod = useModule(moduleId);
  const outside = mod?.outside ?? null;
  const name = mod?.name ?? moduleId;
  const tool = outside?.tool ?? "";
  const kind = outside?.kind ?? "protocol";
  const options = useMemo(() => optionList(outside?.options), [outside?.options]);
  const defaults = useMemo(() => defaultsOf(options), [options]);
  const sanitize = useCallback((saved: unknown) => sanitizeValues(saved, options), [options]);

  const inputs = useFileInputs(moduleId);
  const [values, setValues] = useModuleOptions<OptionValues>(moduleId, defaults, sanitize);
  const [running, setRunning] = useState(false);
  const [checking, setChecking] = useState(false);
  const [inputErrors, setInputErrors] = useState<Record<string, string>>({});
  const [allOutputs, setAllOutputs] = useState(false);
  const jobs = useToolJobs(moduleId);

  const check = useCallback(async () => {
    if (!tool) return;
    setChecking(true);
    try {
      await OutsideService.Check(tool);
    } catch (e) {
      fail(e);
    } finally {
      setChecking(false);
    }
  }, [tool]);

  // Checks run when the tool is opened (never at start-up); the descriptor refreshes through modules:changed.
  useEffect(() => {
    void check();
  }, [check]);

  const latest = useMemo(() => jobs.find((j) => j.status === JobStatus.JobDone), [jobs]);
  const result = useMemo(() => parseOutsideResult(latest?.resultJson), [latest?.resultJson]);
  const files = useMemo(() => new Map<string, KnownFile>((latest?.outputs ?? []).map((o) => [o.path, { id: o.id, missing: o.missing }])), [latest?.outputs]);

  if (!mod || !outside) {
    return (
      <div className={styles.gone}>
        <EmptyLine title="This tool isn't available." body="It may have been removed or turned off in Settings → Outside tools." />
        <Button size="sm" variant="secondary" icon="settings" onClick={openSettingsOutside}>
          Open Settings
        </Button>
      </div>
    );
  }

  const launchKind = kind === "launch";
  const status = outside.status;
  const blocked = status === NOT_SET_UP || status === NEEDS_APPROVAL || status === DISABLED;
  const blockedReason =
    status === NOT_SET_UP
      ? outside.message || `${name} isn't set up`
      : status === NEEDS_APPROVAL
        ? `${name}'s command changed or isn't approved yet`
        : status === DISABLED
          ? `${name} is turned off in Settings`
          : "";

  const paths = inputs.files.map((f) => f.path);

  const launch = async () => {
    setRunning(true);
    try {
      await OutsideService.Launch(tool, paths);
    } catch (e) {
      fail(e);
    } finally {
      setRunning(false);
    }
  };

  const onRun = async () => {
    if (launchKind) return launch();
    setRunning(true);
    const res = await submitJobs(() => enqueueOutside(tool, paths, values), paths, ["job", "jobs"]);
    setRunning(false);
    setInputErrors(res.inputErrors);
  };

  const more = (): MenuItem[] => {
    const items: MenuItem[] = [{ id: "folder", label: `Open ${name}'s folder`, icon: "folder-open", tip: "Show the folder the tool lives in", onSelect: () => void OutsideService.OpenFolder(tool).catch(fail) }];
    if (outside.canLaunch && !launchKind) {
      items.push({
        id: "launch",
        label: `Open ${name}`,
        icon: "external-link",
        tip: `Start ${name}'s own program${paths.length > 0 ? " with the files above" : ""}`,
        disabled: blocked,
        onSelect: () => void launch(),
      });
    }
    items.push({ id: "settings", label: "Settings for this tool", icon: "settings", tip: "Check, approve, move or remove this tool", onSelect: openSettingsOutside });
    return items;
  };

  const banner =
    status === NOT_SET_UP ? (
      <Banner
        tone="warn"
        title={outside.message || `${name} isn't set up`}
        action={
          <>
            <Button size="sm" variant="secondary" icon="folder-open" data-tip={`Show ${name}'s folder`} onClick={() => void OutsideService.OpenFolder(tool).catch(fail)}>
              Open {name} folder
            </Button>
            <Button size="sm" variant="secondary" icon="refresh-cw" loading={checking} data-tip="Run the tool's checks again, e.g. after fixing it" onClick={() => void check()}>
              Check again
            </Button>
          </>
        }
      >
        {outside.hint}
      </Banner>
    ) : status === NEEDS_APPROVAL ? (
      <Banner
        tone="warn"
        title={`${name}'s command changed or isn't approved yet`}
        action={
          <Button size="sm" variant="secondary" icon="settings" data-tip="Open Settings to see the command and approve it" onClick={openSettingsOutside}>
            Approve in Settings
          </Button>
        }
      >
        Toolbox runs it only after you approve exactly what it will run.
      </Banner>
    ) : null;

  const outputs = latest?.outputs ?? [];
  const shownOutputs = allOutputs ? outputs : outputs.slice(0, MAX_OUTPUT_ROWS);

  return (
    <>
      <ToolHeader aria-label={name}>
        {launchKind && (
          <Button size="sm" variant="primary" icon="external-link" loading={running} disabled={blocked} data-tip={blocked ? blockedReason : `Start ${name}${paths.length > 0 ? " with the files above" : ""}`} onClick={() => void launch()}>
            Open {name}
          </Button>
        )}
        <MenuButton label="More" icon="ellipsis" size="sm" items={more} />
      </ToolHeader>
      <FileToolLayout
        moduleId={moduleId}
        inputs={inputs}
        runLabel={launchKind ? (paths.length === 0 ? `Open ${name}` : `Open ${name} with ${paths.length} ${paths.length === 1 ? "file" : "files"}`) : runLabel("Run", paths.length, "file", "files")}
        onRun={onRun}
        running={running}
        runDisabledReason={blocked ? blockedReason : undefined}
        inputErrors={inputErrors}
        primary={
          <>
            {banner}
            <OutsideOptionsForm options={options} values={values} onChange={setValues} show="primary" />
          </>
        }
        advanced={options.some((o) => !o.primary) ? <OutsideOptionsForm options={options} values={values} onChange={setValues} show="rest" /> : undefined}
        advancedSummary={summarize(optionsSummary(options.filter((o) => !o.primary), values))}
        results={
          launchKind ? undefined : (
            <>
              <Section label="Results" tip="What the last run found or made">
                {!latest || !result ? (
                  <EmptyLine title="No results yet." body={`Run ${name} and what it made appears here.`} />
                ) : (
                  <div className={styles.result}>
                    {result.summary !== "" && (
                      <p className={styles.summary} aria-label="Summary">
                        <span>{result.summary}</span>
                        <TextActions text={result.summary} filename={`${name} summary.txt`} what="summary" />
                      </p>
                    )}
                    {result.table && <ResultsTable table={result.table} files={files} label={`${name} results`} />}
                    {outputs.length > 0 && (
                      <div className={styles.rows} aria-label="Files made">
                        {shownOutputs.map((o) => (
                          <ResultRow key={o.id} path={o.path} outputId={o.id} missing={o.missing} name={o.name} sizeBytes={o.sizeBytes} at={o.createdAt} moduleId={moduleId} />
                        ))}
                        {outputs.length > MAX_OUTPUT_ROWS && (
                          <Button size="sm" variant="ghost" onClick={() => setAllOutputs((v) => !v)}>
                            {allOutputs ? "Show fewer files" : `Show all ${outputs.length} files`}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </Section>
              <RecentResults moduleId={moduleId} label="Past results" tip={`Files ${name} made before, newest first; the Library has them all`} />
            </>
          )
        }
      />
    </>
  );
}

