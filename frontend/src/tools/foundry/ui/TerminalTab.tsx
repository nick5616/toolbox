/** The Terminal tab (SPEC §9.3): live run view, transcript, Take the wheel, project shell. Frozen props. */
import { takePendingWheel, WHEEL_EVENT } from "./keys";
import { modeLabel } from "@/foundry/selectors";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, IconButton, MenuButton, SegmentedControl, Select, toast } from "@/components";
import { FoundryService, type FoundryItem, type FoundryRunRecord } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { copyText } from "@/lib/copy";
import { saveTextAs } from "@/lib/saveText";
import { sortRuns, defaultRun, runKindLabel, runStatusLabel, runStatusTone } from "@/foundry/term/runs";
import { useRunSelection } from "@/foundry/term/selection";
import { Chip, Empty } from "./kit";
import { PtyPane } from "./PtyPane";
import { RunLive } from "./RunLive";
import { TranscriptView } from "./TranscriptView";
import type { XtermHandle } from "./Xterm";
import { useItemRuns } from "./useItemRuns";
import styles from "./Terminal.module.css";

type View = "live" | "transcript";

function clock(ms: number): string {
  return ms > 0 ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
}

function runOption(r: FoundryRunRecord): string {
  const parts = [r.status === "running" ? "● Live" : "", runKindLabel(r.kind), r.model, clock(r.startedAt)].filter(Boolean);
  return parts.join(" · ");
}

function fail(title: string, e: unknown) {
  toast({ title, description: toAppError(e).message, tone: "danger" });
}

export function TerminalTab({ item }: { item: FoundryItem }) {
  const { runs, loaded } = useItemRuns(item.id);
  const picked = useRunSelection((s) => s.byItem[item.id] ?? "");
  const session = useRunSelection((s) => s.sessions[item.id] ?? null);
  const select = useRunSelection((s) => s.select);
  const setSession = useRunSelection((s) => s.setSession);
  const view: View = useRunSelection((s) => s.views[item.id] ?? "live");
  const setViewFor = useRunSelection((s) => s.setView);
  const setView = (v: View) => setViewFor(item.id, v);
  const [following, setFollowing] = useState(true);
  const live = useRef<XtermHandle | null>(null);

  const sorted = useMemo(() => sortRuns(runs), [runs]);
  const run = useMemo(() => sorted.find((r) => r.id === picked) ?? defaultRun(sorted), [sorted, picked]);
  const running = run?.status === "running";

  const size = () => live.current?.size() ?? { cols: 110, rows: 30 };

  const takeWheel = async () => {
    const { cols, rows } = size();
    try {
      const ptyId = await FoundryService.TakeWheel(item.id, cols, rows);
      setSession(item.id, { kind: "wheel", ptyId });
    } catch (e) {
      fail("Couldn't take the wheel", e);
    }
  };
  // "Take the wheel" from the chamber's header (or T) lands here.
  useEffect(() => {
    if (!session && takePendingWheel(item.id)) void takeWheel();
  });
  useEffect(() => {
    const onWheel = () => {
      if (!useRunSelection.getState().sessions[item.id] && takePendingWheel(item.id)) void takeWheel();
    };
    window.addEventListener(WHEEL_EVENT, onWheel);
    return () => window.removeEventListener(WHEEL_EVENT, onWheel);
  });
  const handBack = async (closePty: boolean) => {
    if (closePty && session) await FoundryService.PtyClose(session.ptyId).catch(() => undefined);
    try {
      await FoundryService.HandBack(item.id);
    } catch (e) {
      fail("Couldn't hand back", e);
    }
    setSession(item.id, null);
  };
  const openShell = async () => {
    const { cols, rows } = size();
    try {
      const ptyId = await FoundryService.OpenShell(item.projectId, cols, rows);
      setSession(item.id, { kind: "shell", ptyId });
    } catch (e) {
      fail("Couldn't open a shell", e);
    }
  };
  const closeShell = async () => {
    if (session) await FoundryService.PtyClose(session.ptyId).catch(() => undefined);
    setSession(item.id, null);
  };
  const cancelRun = async () => {
    if (!run) return;
    try {
      await FoundryService.CancelRun(run.id);
    } catch (e) {
      fail("Couldn't cancel the run", e);
    }
  };
  const systemTerminal = async () => {
    try {
      await FoundryService.OpenInSystemTerminal(item.id);
    } catch (e) {
      fail("Couldn't open a terminal", e);
    }
  };
  const outputText = () => live.current?.getSelection() || live.current?.getText() || "";

  // ── interactive session ──
  if (session) {
    const wheel = session.kind === "wheel";
    return (
      <div className={styles.tab}>
        <header className={styles.head}>
          <Chip tone={wheel ? "sunstone" : "ichor"}>{wheel ? "You have the wheel" : "Project shell"}</Chip>
          <span className={styles.hint}>{wheel ? "This item is paused while you work. Hand back to let Foundry carry on." : "A shell in the project folder."}</span>
          <span className={styles.spacer} />
          {wheel ? (
            <Button size="sm" variant="primary" icon="rotate-cw" onClick={() => void handBack(true)}>
              Hand back
            </Button>
          ) : (
            <Button size="sm" onClick={() => void closeShell()}>
              Close shell
            </Button>
          )}
        </header>
        <div className={styles.body}>
          <PtyPane
            key={session.ptyId}
            ptyId={session.ptyId}
            closeOnClose={false}
            closeLabel={wheel ? "Hand back" : "Close"}
            label={wheel ? "Interactive Claude Code session" : "Project shell"}
            onClose={() => void (wheel ? handBack(false) : closeShell())}
          />
        </div>
      </div>
    );
  }

  if (!run) {
    return (
      <div className={styles.tab}>
        <Empty title={loaded ? "No run yet" : "Loading runs…"}>
          {loaded && (
            <Button size="sm" onClick={() => void openShell()}>
              Open a project shell
            </Button>
          )}
        </Empty>
      </div>
    );
  }

  const options = sorted.map((r) => ({ value: r.id, label: runOption(r) }));

  return (
    <div className={styles.tab}>
      <div className={styles.headWrap}>
        <header className={styles.head}>
          <Select<string> size="sm" aria-label="Run" className={styles.picker} value={run.id} options={options} onChange={(v) => select(item.id, v)} />
          <Chip tone={runStatusTone(run.status)}>{runStatusLabel(run.status)}</Chip>
          <span className={styles.meta}>
            {run.billing && (
              <Chip tone={run.billing === "api" ? "sunstone" : "pearl"} title={run.billing === "api" ? "Billed to your API key" : "Covered by your plan"}>
                {run.billing}
              </Chip>
            )}
            {run.mode && <Chip title="Permission mode">{modeLabel(run.mode)}</Chip>}
            {run.effort && <Chip title="Effort">{run.effort}</Chip>}
          </span>
          <span className={styles.spacer} />
          <SegmentedControl<View>
            size="sm"
            aria-label="View"
            value={view}
            onChange={setView}
            options={[
              { value: "live", label: "Live" },
              { value: "transcript", label: "Transcript" },
            ]}
          />
          {running && (
            <Button size="sm" variant="danger" icon="square" onClick={() => void cancelRun()}>
              Cancel run
            </Button>
          )}
          <Button size="sm" variant="secondary" icon="hand" collapsible onClick={() => void takeWheel()} title="Pause this item and work in the session yourself">
            Take the wheel
          </Button>
          {view === "live" && (
            <>
              <IconButton size="sm" icon="copy" label="Copy output" onClick={() => void copyText(outputText(), { what: "output" })} />
              <IconButton size="sm" icon="download" label="Save output as…" onClick={() => void saveTextAs(outputText(), `${item.id}-${run.kind}.txt`)} />
            </>
          )}
          <MenuButton
            label="More"
            icon="ellipsis"
            size="sm"
            variant="ghost"
            items={() => [
              { id: "sys", label: "Open in system terminal", icon: "external-link", onSelect: () => void systemTerminal() },
              { id: "shell", label: "Project shell", icon: "folder-open", onSelect: () => void openShell() },
            ]}
          />
        </header>
      </div>
      <div className={styles.body}>
        {view === "live" ? (
          <>
            <RunLive key={run.id} runId={run.id} running={!!running} handleRef={live} onFollowChange={setFollowing} onShowTranscript={() => setView("transcript")} />
            {!following && (
              <IconButton className={styles.jump} icon="arrow-down" label="Jump to latest" variant="secondary" onClick={() => live.current?.scrollToBottom()} />
            )}
          </>
        ) : (
          <TranscriptView key={run.id} runId={run.id} live={running} />
        )}
      </div>
    </div>
  );
}
