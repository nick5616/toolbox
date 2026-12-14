import { useEffect, useState } from "react";
import { Button, Icon, cx, type IconName } from "@/components";
import { FilesService, JobStatus, OutputKind, WaitKind, type RunFile } from "@/lib/api";
import { useJobs } from "@/state/jobs";
import { useModules } from "@/state/modules";
import { usePipelines, type WaitingCell } from "@/state/pipelines";
import { useUI } from "@/state/ui";
import { baseName } from "./RunGridModel";
import { adoptedJobs, continueCheck, continueManual, doItMyself, hasDoneAdopted, retryStep, skipStep, stopItem } from "./NeedsYouCardActions";
import { Capped } from "./Capped";
import { FileActions } from "@/tools/_kit";
import { requestFly } from "./circuit/fly";
import { KIND_ICON } from "./RunResultsFileRow";
import styles from "./NeedsYouCard.module.css";

function Thumb({ file }: { file: RunFile }) {
  const [url, setUrl] = useState("");
  const image = file.kind === OutputKind.KindImage;
  useEffect(() => {
    if (!image) return;
    let live = true;
    FilesService.ImageThumb(file.path, 96)
      .then((u) => live && setUrl(u))
      .catch(() => live && setUrl(""));
    return () => {
      live = false;
    };
  }, [image, file.path]);
  if (url) return <img className={styles.thumb} src={url} alt="" />;
  return (
    <span className={styles.tile} aria-hidden="true">
      <Icon name={KIND_ICON[file.kind] ?? "file"} size={20} />
    </span>
  );
}

function CheckBody({ w }: { w: WaitingCell }) {
  const files = w.cell.inputs;
  const [off, setOff] = useState<Set<string>>(new Set());
  const kept = files.filter((f) => !off.has(f.path));
  const toggle = (p: string) =>
    setOff((cur) => {
      const next = new Set(cur);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  return (
    <>
      <ul className={styles.checks}>
        <Capped items={files} noun="files" inList>
          {(f) => (
            <li key={f.path} className={cx(styles.check, off.has(f.path) && styles.off)}>
              <input type="checkbox" data-tip="Untick to leave this file out of the next steps" aria-label={f.name || baseName(f.path)} checked={!off.has(f.path)} onChange={() => toggle(f.path)} />
              <Thumb file={f} />
              <span className={styles.fileName} data-tip={f.path}>
                {f.name || baseName(f.path)}
              </span>
              <FileActions path={f.path} outputId={f.outputId || undefined} disabled={f.missing} moduleId="pipelines" />
            </li>
          )}
        </Capped>
      </ul>
      <div className={styles.actions}>
        <Button variant="primary" data-tip={kept.length === 0 ? "No files are ticked, so nothing would carry on" : "Carry on to the next step with only the ticked files"} onClick={() => continueCheck(w, kept.map((f) => f.path))}>
          {`Continue with ${kept.length} ${kept.length === 1 ? "file" : "files"}`}
        </Button>
        <Button variant="ghost" data-tip="Give up on this file: its remaining steps are cancelled, other files go on" onClick={() => stopItem(w)}>
          Stop this file
        </Button>
      </div>
    </>
  );
}

function ManualBody({ w }: { w: WaitingCell }) {
  const byId = useJobs((s) => s.byId);
  const tool = useModules((s) => s.byId[w.step.type]?.name ?? w.step.type);
  const jobs = adoptedJobs(w, byId);
  const canContinue = hasDoneAdopted(jobs);
  const inputs = w.cell.inputs;
  return (
    <>
      {w.cell.error && <Problem w={w} lead={`${tool} couldn't do it by itself; do it there, then Continue`} />}
      <FileList files={inputs} />
      {jobs.length > 0 && (
        <ul className={styles.plain} aria-label="Jobs so far">
          {jobs.map((j) => (
            <li key={j.id} className={styles.made}>
              {j.status === JobStatus.JobDone
                ? `Made in ${tool}: ${j.outputs.map((o) => o.name).join(", ") || j.title}`
                : `${j.title || j.id}: ${j.status}`}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.actions}>
        <Button
          icon="external-link"
          data-tip={`Open ${tool} with these files loaded, ready for you to work`}
          onClick={() => useUI.getState().handOff({ moduleId: w.step.type, inputs: inputs.map((f) => f.path) })}
        >
          {`Open ${tool}`}
        </Button>
        <Button variant="primary" disabled={!canContinue} data-tip={canContinue ? "You are done here: carry on with what you made" : `Finish a ${tool} job first, then continue`} onClick={() => continueManual(w, false)}>
          Continue
        </Button>
        {!canContinue && (
          <Button variant="ghost" data-tip="Skip your own edit and carry on with the file as it was" onClick={() => continueManual(w, true)}>
            Continue with the original file
          </Button>
        )}
        <Button variant="ghost" data-tip="Leave this step out and carry on with the next one" onClick={() => skipStep(w)}>
          Skip step
        </Button>
        <Button variant="ghost" data-tip="Give up on this file: its remaining steps are cancelled, other files go on" onClick={() => stopItem(w)}>
          Stop this file
        </Button>
      </div>
    </>
  );
}

/** The files a waiting step holds: names, only the first ones when there are many. */
function FileList({ files }: { files: readonly RunFile[] }) {
  if (files.length === 0) return null;
  return (
    <ul className={styles.plain} aria-label="Files">
      <Capped items={files} limit={8} noun="files" inList>
        {(f) => (
          <li key={f.path} className={styles.fileName} data-tip={f.path}>
            {f.name || baseName(f.path)}
          </li>
        )}
      </Capped>
    </ul>
  );
}

/** What went wrong, in the tool's own words, with its hint. */
function Problem({ w, lead }: { w: WaitingCell; lead: string }) {
  return (
    <div className={styles.problem} role="alert">
      <div className={styles.problemLead}>{lead}</div>
      <div className={styles.problemText}>{w.cell.error}</div>
      {w.cell.errorHint && <div className={styles.problemHint}>{w.cell.errorHint}</div>}
      {w.cell.message && <div className={styles.problemHint}>{w.cell.message}</div>}
    </div>
  );
}

function ProblemBody({ w }: { w: WaitingCell }) {
  const tool = useModules((s) => s.byId[w.step.type]?.name ?? w.step.type);
  const inputs = w.cell.inputs;
  const yourself = () =>
    void doItMyself(w).then((ok) => {
      if (ok) useUI.getState().handOff({ moduleId: w.step.type, inputs: inputs.map((f) => f.path) });
    });
  return (
    <>
      <Problem w={w} lead={`${tool} stopped and is holding this file for you`} />
      <FileList files={inputs} />
      <div className={styles.actions}>
        <Button variant="primary" icon="rotate-ccw" data-tip="Run this step again as it is, once you've fixed what it needed" onClick={() => retryStep(w)}>
          Try again
        </Button>
        <Button icon="external-link" data-tip={`Open ${tool} with these files and do this step yourself; the run carries on with what you make there`} onClick={yourself}>
          {`Do it myself in ${tool}`}
        </Button>
        <Button variant="ghost" data-tip="Leave this step out and carry on with the files as they are" onClick={() => skipStep(w)}>
          Skip step
        </Button>
        <Button variant="ghost" data-tip="Give up on this file: its remaining steps are cancelled, other files go on" onClick={() => stopItem(w)}>
          Stop this file
        </Button>
      </div>
    </>
  );
}

function YouBody({ w }: { w: WaitingCell }) {
  const tool = useModules((s) => s.byId[w.step.type]?.name ?? w.step.type);
  return (
    <>
      <div className={styles.ask}>
        <div className={styles.problemText}>{w.cell.message || `${tool} is waiting for you`}</div>
        {w.cell.errorHint && <div className={styles.problemHint}>{w.cell.errorHint}</div>}
      </div>
      <div className={styles.actions}>
        <Button variant="primary" icon="external-link" data-tip={`Open ${tool}; the run carries on by itself once you're done there`} onClick={() => useUI.getState().navigate(w.step.type)}>
          {`Open ${tool}`}
        </Button>
        <Button variant="ghost" data-tip="Leave this step out and carry on with the files as they are" onClick={() => skipStep(w)}>
          Skip step
        </Button>
        <Button variant="ghost" data-tip="Give up on this file: its remaining steps are cancelled, other files go on" onClick={() => stopItem(w)}>
          Stop this file
        </Button>
      </div>
    </>
  );
}

const ICON: Partial<Record<WaitKind, IconName>> = {
  [WaitKind.WaitCheck]: "eye",
  [WaitKind.WaitProblem]: "circle-alert",
};

/** One cell waiting for the person (SPEC.md §11.7): check files, do a step in its tool, a tool waiting on you, or a step that stopped on a problem. */
export function NeedsYouCard({ w, showRun = false }: { w: WaitingCell; showRun?: boolean }) {
  const tool = useModules((s) => s.byId[w.step.type]?.name ?? w.step.type);
  const label = w.step.label || (w.kind === WaitKind.WaitCheck ? "Check files" : tool);
  const problem = w.kind === WaitKind.WaitProblem || (w.kind === WaitKind.WaitManual && !!w.cell.error);
  return (
    <section className={cx(styles.card, problem && styles.cardProblem)} aria-label={`${w.run.name} · ${w.item.label}`}>
      <header className={styles.head}>
        <Icon name={ICON[w.kind] ?? "hand"} size={16} className={styles.icon} />
        <div className={styles.titles}>
          <div className={styles.title}>
            {w.run.name} · {w.item.label}
          </div>
          <div className={styles.sub}>{w.step.note ? `${label} · ${w.step.note}` : label}</div>
        </div>
        {showRun && (
          <Button size="sm" variant="ghost" className={styles.showRun} data-tip="Open this run to see all its steps" onClick={() => {
              requestFly(w.run.id, w.step.id);
              usePipelines.getState().showRun(w.run.id);
            }}>
            Show run
          </Button>
        )}
      </header>
      {w.kind === WaitKind.WaitCheck ? <CheckBody w={w} /> : w.kind === WaitKind.WaitProblem ? <ProblemBody w={w} /> : w.kind === WaitKind.WaitYou ? <YouBody w={w} /> : <ManualBody w={w} />}
    </section>
  );
}
