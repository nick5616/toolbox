import { Fragment, useState } from "react";
import { Banner, Button, Icon, cx, toast } from "@/components";
import { RecallService, type RecallSource } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { openTool } from "@/lib/openTool";
import { displayText } from "@/lib/displayPath";
import { TextActions } from "../_kit";
import { SourcePanel } from "./SourcePanel";
import { answerFileName, answerMarkdown, splitCitations } from "./citations";
import type { Turn } from "./session";
import styles from "./recall.module.css";

const SCOPE_WORD: Record<string, string> = { all: "everything", notes: "notes", project: "a project", folder: "a folder", week: "this week" };

export interface TurnCardProps {
  turn: Turn;
  onStop(): void;
  onAskAgain(): void;
}

/** One question and its answer, glowing Aurora while the local model works. */
export function TurnCard({ turn, onStop, onAskAgain }: TurnCardProps) {
  const [open, setOpen] = useState<number | null>(null);
  const a = turn.answer;
  const sources = a?.sources ?? [];
  const byN = new Map<number, RecallSource>(sources.map((s) => [s.n, s]));
  const thinking = turn.state === "thinking";

  const saveToNote = async () => {
    if (!a) return;
    try {
      const path = await RecallService.SaveToDaily(a);
      toast({ title: "Added to today's note", description: displayText(path), tone: "success", action: { label: "Open note", onClick: () => void openTool("notes", [path]) } });
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };

  const toNotebook = () => {
    if (!a) return;
    void openTool("notes", [], { text: { title: `Recall: ${a.question}`, body: answerMarkdown(a) } });
  };

  const cited = new Set(a?.cited ?? []);
  const uncited = sources.filter((s) => !cited.has(s.n));

  return (
    <article className={styles.turn} aria-busy={thinking}>
      <p className={styles.question}>{turn.question}</p>
      <div className={cx(styles.answer, thinking && styles.thinking, turn.state === "error" && styles.failed)}>
        {thinking && (
          <>
            <div className={cx("forge-run", styles.runBar)} role="progressbar" aria-label="Reading your notes" />
            <div className={styles.thinkRow}>
              <span>Reading {SCOPE_WORD[turn.scope.kind] ?? "your notes"} and thinking…</span>
              <Button size="sm" variant="ghost" onClick={onStop} data-tip="Stop this question">
                Stop
              </Button>
            </div>
          </>
        )}
        {turn.state === "stopped" && <p className={styles.dim}>Stopped.</p>}
        {turn.state === "error" && (
          <Banner tone="danger" title="Couldn't answer">
            {turn.error}
            <Button size="sm" variant="secondary" onClick={onAskAgain}>
              Try again
            </Button>
          </Banner>
        )}
        {a && turn.state === "done" && (
          <>
            <p className={styles.text}>
              {splitCitations(a.text, sources.length).map((seg, k) =>
                "text" in seg ? (
                  <Fragment key={k}>{seg.text}</Fragment>
                ) : (
                  <span key={k} className={styles.cites}>
                    {seg.cite.map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={cx(styles.chip, open === n && styles.chipOn)}
                        aria-pressed={open === n}
                        data-tip={byN.get(n) ? `${byN.get(n)!.title} — see the passage` : "Source"}
                        onClick={() => setOpen(open === n ? null : n)}
                      >
                        {n}
                      </button>
                    ))}
                  </span>
                ),
              )}
            </p>
            {open !== null && byN.get(open) && <SourcePanel source={byN.get(open)!} onClose={() => setOpen(null)} />}
            {sources.length > 0 && (
              <div className={styles.sources} aria-label="Sources">
                {sources.map((s) => (
                  <button
                    key={s.n}
                    type="button"
                    className={cx(styles.sourceChip, cited.has(s.n) ? styles.cited : styles.read, open === s.n && styles.chipOn)}
                    data-tip={cited.has(s.n) ? "Cited in the answer" : "Read, not cited"}
                    onClick={() => setOpen(open === s.n ? null : s.n)}
                  >
                    <Icon name={s.kind === "note" ? "file-text" : s.kind === "inbox" ? "inbox" : "file"} size={12} />
                    <span>
                      {s.n} · {s.title}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {a.empty && <p className={styles.dim}>Try another scope, or fewer words; Smart search also reads transcripts and scans once it has indexed them.</p>}
            {uncited.length > 0 && cited.size > 0 && <p className={styles.dim}>{uncited.length} more passage{uncited.length === 1 ? "" : "s"} read but not cited.</p>}
            <div className={styles.answerBar}>
              <TextActions text={() => answerMarkdown(a)} filename={answerFileName(a)} what="answer" />
              <Button size="sm" variant="secondary" disabled={a.empty} data-tip="Add this answer and its sources to today's daily note" onClick={() => void saveToNote()}>
                Add to today's note
              </Button>
              <Button size="sm" variant="ghost" disabled={a.empty} data-tip="Send this answer to Notebook as a new note" onClick={toNotebook}>
                Send to Notebook
              </Button>
              <Button size="sm" variant="ghost" data-tip="Ask this question again" onClick={onAskAgain}>
                Ask again
              </Button>
            </div>
          </>
        )}
      </div>
    </article>
  );
}
