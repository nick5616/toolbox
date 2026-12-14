import { useCallback, useEffect, useRef, useState } from "react";
import { Banner, Button, ClickInHost, EmptyState, SegmentedControl, Select, TextArea, ToolHeader, toast } from "@/components";
import { FilesService, RecallScopeKind, RecallService, type RecallProjectChip, type RecallScope, type RecallStatus } from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { useToolHandoff } from "@/lib/embed";
import { toAppError } from "@/lib/errors";
import { displayPath } from "@/lib/displayPath";
import { openTool } from "@/lib/openTool";
import type { ToolViewProps } from "@/tools";
import { DepsGate, RecentResults, setRequiresOverride } from "../_kit";
import { TurnCard } from "./TurnCard";
import { useRecall } from "./session";
import styles from "./recall.module.css";

const LLAMA_RUNTIME_ID = "llama-runtime";
const SUGGESTIONS = ["What did I work on this week?", "What did I decide about…", "Where did I write down…", "Summarise my notes about…"];

const SCOPES = [
  { value: RecallScopeKind.ScopeAll, label: "All", tip: "Your notes, Inbox and everything Smart search has read" },
  { value: RecallScopeKind.ScopeNotes, label: "Notes", tip: "Only your Notebook notes" },
  { value: RecallScopeKind.ScopeProject, label: "A project", tip: "One Workbench project: its note, files and Inbox items" },
  { value: RecallScopeKind.ScopeFolder, label: "A folder", tip: "Files and notes inside one folder" },
  { value: RecallScopeKind.ScopeWeek, label: "This week", tip: "Only what was written or made in the last 7 days" },
] as const;

function folderName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

export default function RecallView({ moduleId }: ToolViewProps) {
  const turns = useRecall((s) => s.turns);
  const ask = useRecall((s) => s.ask);
  const stop = useRecall((s) => s.stop);
  const clear = useRecall((s) => s.clear);

  const [status, setStatus] = useState<RecallStatus | null>(null);
  const [projects, setProjects] = useState<RecallProjectChip[]>([]);
  const [scope, setScope] = useState<RecallScope>({ kind: RecallScopeKind.ScopeAll, ref: "" });
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  const refresh = useCallback(() => {
    RecallService.Status()
      .then(setStatus)
      .catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));
  }, []);
  useEffect(() => {
    refresh();
    RecallService.Projects()
      .then((p) => setProjects(p ?? []))
      .catch(() => undefined);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  // The chat engine is only needed for local models; Ollama models need nothing installed here.
  const ollama = status?.model.startsWith("ollama:") ?? false;
  useEffect(() => {
    setRequiresOverride(moduleId, ollama ? null : [LLAMA_RUNTIME_ID]);
    return () => setRequiresOverride(moduleId, null);
  }, [moduleId, ollama]);

  useToolHandoff("recall", (h) => {
    if (h.text) setText(h.text.title);
  });

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [turns.length]);

  const needsRef = (scope.kind === RecallScopeKind.ScopeProject || scope.kind === RecallScopeKind.ScopeFolder) && scope.ref === "";
  const ready = status?.ready ?? false;
  const reason = !ready ? (status?.problem ?? "Checking…") : needsRef ? "Choose which project or folder to read" : text.trim() === "" ? "Type a question" : "";
  const busy = turns.some((t) => t.state === "thinking");

  const send = () => {
    if (reason !== "") return;
    const q = text;
    setText("");
    void ask(q, scope);
  };

  const pickScope = (kind: RecallScopeKind) => {
    if (kind === RecallScopeKind.ScopeProject) setScope({ kind, ref: projects[0]?.id ?? "" });
    else setScope({ kind, ref: "" });
  };
  const pickFolder = async () => {
    try {
      const dir = await FilesService.PickFolder("Read this folder");
      if (dir) setScope({ kind: RecallScopeKind.ScopeFolder, ref: dir });
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };

  useCommands(
    [
      { id: "recall.ask", title: "Ask your notes…", section: "Recall", icon: "message-circle-question", keywords: ["question", "search", "notes", "answer"], run: () => input.current?.focus() },
      { id: "recall.clear", title: "Clear Recall's answers", section: "Recall", icon: "x", run: clear },
    ],
    [clear],
  );

  return (
    <ClickInHost className={styles.root}>
      <ToolHeader aria-label="Recall">
        <div className={styles.scopeRow}>
          <SegmentedControl size="sm" aria-label="What to read" value={scope.kind} onChange={pickScope} options={SCOPES.map((s) => ({ value: s.value, label: s.label, tip: s.tip }))} />
          {scope.kind === RecallScopeKind.ScopeProject &&
            (projects.length > 0 ? (
              <Select size="sm" aria-label="Project" value={scope.ref} onChange={(ref) => setScope({ kind: scope.kind, ref })} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
            ) : (
              <span className={styles.dim}>No projects yet</span>
            ))}
          {scope.kind === RecallScopeKind.ScopeFolder && (
            <Button size="sm" variant="secondary" data-tip={scope.ref ? displayPath(scope.ref) : "Choose the folder to read"} onClick={() => void pickFolder()}>
              {scope.ref ? folderName(scope.ref) : "Choose…"}
            </Button>
          )}
        </div>
        {turns.length > 0 && (
          <Button size="sm" variant="ghost" icon="x" data-tip="Clear the answers on screen. Nothing is stored." onClick={clear}>
            Clear
          </Button>
        )}
      </ToolHeader>

      <div className={styles.gate}>
        <DepsGate moduleId={moduleId} />
        {status && !status.ready && (
          <Banner tone="warn" title="Recall needs a chat model">
            {status.problem || "Download a model in Local Chat first."}
            <Button size="sm" variant="secondary" onClick={() => void openTool("llm-chat")}>
              Open Local Chat
            </Button>
          </Banner>
        )}
      </div>

      <div className={styles.scroll} role="log" aria-label="Answers">
        {turns.length === 0 ? (
          <div className={styles.emptyWrap}>
            <EmptyState
              icon="message-circle-question"
              title="Ask your own notes"
              body={
                status
                  ? `Reads ${status.notes.toLocaleString()} note${status.notes === 1 ? "" : "s"} and your Inbox${status.searchReady ? ", plus transcripts, scans, captions and documents Smart search has read" : ". Install Smart search to include transcripts, scans, captions and documents"}. Every answer cites what it used. Nothing leaves this computer.`
                  : "Every answer cites what it used. Nothing leaves this computer."
              }
              action={
                <div className={styles.suggest}>
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" className={styles.suggestion} onClick={() => (s.endsWith("…") ? (setText(s.slice(0, -1)), input.current?.focus()) : (setText(""), void ask(s, scope)))}>
                      {s}
                    </button>
                  ))}
                </div>
              }
            />
            <RecentResults moduleId={moduleId} label="Saved answers" limit={4} icon="message-circle-question" tip="Answers the Ask your notes step wrote, newest first" />
          </div>
        ) : (
          turns.map((t) => <TurnCard key={t.id} turn={t} onStop={() => stop(t.id)} onAskAgain={() => void ask(t.question, t.scope)} />)
        )}
        <div ref={end} />
      </div>

      <form
        className={styles.composer}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <TextArea
          ref={input}
          minRows={1}
          maxRows={5}
          value={text}
          placeholder="Ask about your notes, projects and files…"
          aria-label="Your question"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <Button type="submit" variant="primary" icon="send" loading={busy && false} disabled={reason !== ""} data-tip={reason || "Ask (Enter)"}>
          Ask
        </Button>
      </form>
    </ClickInHost>
  );
}
