import { Button, Icon, IconButton, toast } from "@/components";
import type { RecallSource } from "@/lib/api";
import { displayPath, displayText } from "@/lib/displayPath";
import { openTool } from "@/lib/openTool";
import { useModules } from "@/state/modules";
import { FileActions } from "../_kit";
import { useOutputId } from "./useOutputId";
import { positionLabel } from "./citations";
import styles from "./recall.module.css";

const KIND_ICON = { note: "file-text", file: "file", inbox: "inbox" } as const;

/** One cited passage: where it is, what it says, and a way to open the source at it. */
export function SourcePanel({ source, onClose }: { source: RecallSource; onClose: () => void }) {
  const outputId = useOutputId(source.kind === "file" ? source.path : "");
  const where = positionLabel(source);
  const hasNotebook = useModules((s) => Boolean(s.byId["notes"]));

  const openNote = () => {
    if (!hasNotebook) {
      toast({ title: "Notebook isn't available", tone: "warn" });
      return;
    }
    // Notebook scrolls to the line when it understands the preset; otherwise it just opens the note.
    void openTool("notes", [source.path], source.line > 0 ? { action: `line:${source.line}` } : {});
  };

  return (
    <section className={styles.source} aria-label={`Source ${source.n}: ${source.title}`}>
      <header className={styles.sourceHead}>
        <Icon name={KIND_ICON[source.kind as keyof typeof KIND_ICON] ?? "file"} size={14} />
        <span className={styles.sourceTitle} data-tip={source.path ? displayPath(source.path) : source.title}>
          [{source.n}] {source.title}
        </span>
        {where && <span className={styles.dim}>{where}</span>}
        <IconButton size="sm" icon="x" label="Close source" onClick={onClose} />
      </header>
      <blockquote className={styles.passage}>{displayText(source.text)}</blockquote>
      <div className={styles.sourceActions}>
        {source.kind === "note" && (
          <Button size="sm" variant="secondary" data-tip="Open the note in Notebook, at this passage when it can" onClick={openNote}>
            Open note
          </Button>
        )}
        {source.kind === "file" && source.path !== "" && <FileActions path={source.path} outputId={outputId || undefined} moduleId="recall" />}
        {source.kind === "inbox" && (
          <Button
            size="sm"
            variant="secondary"
            data-tip="Open Inbox"
            onClick={() => (useModules.getState().byId["inbox"] ? void openTool("inbox") : toast({ title: "Inbox isn't available", tone: "warn" }))}
          >
            Open Inbox
          </Button>
        )}
      </div>
    </section>
  );
}
