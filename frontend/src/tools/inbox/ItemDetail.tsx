import { useEffect, useState } from "react";
import { Button, toast } from "@/components";
import { InboxKind, InboxService, LibraryService, type InboxItem } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import { saveTextAs } from "@/lib/saveText";
import { FileActions } from "../_kit/FileActions";
import { baseName, itemTitle, kindLabel } from "./model";
import { system } from "./system";
import styles from "./ItemDetail.module.css";

/** Library output id of a file the Inbox copied (it lists them), "" when unknown. */
function useOutputId(path: string): string {
  const [id, setId] = useState("");
  useEffect(() => {
    let live = true;
    setId("");
    if (!path) return;
    LibraryService.Detail(path).then(
      (d) => live && setId(d.output?.id ?? ""),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [path]);
  return id;
}

/**
 * The one selected item in full: its text (Copy and Save a copy…), its link
 * (Open), its file (Reveal, Open and Save a copy, where it was put). A tool
 * stands on its own: everything an item holds can be taken out from here.
 */
export function ItemDetail({ item, voiceReady }: { item: InboxItem; voiceReady: boolean }) {
  const outputId = useOutputId(item.path);
  const hasFile = item.path !== "";
  const text = item.text;
  const copy = async (what: string) => {
    try {
      await system.copyText(what);
      toast({ title: "Copied", tone: "success" });
    } catch (e) {
      toast({ title: "Couldn't copy", description: toAppError(e).message, tone: "danger" });
    }
  };
  const again = async () => {
    try {
      await InboxService.Transcribe(item.id);
      toast({ title: "Writing down what was said…", tone: "neutral" });
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };
  const stem = (itemTitle(item) || kindLabel(item.kind)).replace(/[\\/:*?"<>|\r\n]+/g, " ").trim().slice(0, 40) || "Inbox item";

  return (
    <section className={styles.detail} aria-label="Selected item">
      {text.trim() !== "" ? (
        <pre className={styles.text} tabIndex={0}>
          {text}
        </pre>
      ) : null}
      {item.url ? (
        <div className={styles.line}>
          <span className={styles.url} data-tip={item.url}>
            {item.url}
          </span>
          <Button size="sm" variant="secondary" icon="external-link" data-tip="Open the link in your browser" onClick={() => system.openLink(item.url)}>
            Open link
          </Button>
          <Button size="sm" variant="ghost" icon="copy" data-tip="Copy the link" onClick={() => void copy(item.url)}>
            Copy link
          </Button>
        </div>
      ) : null}
      {hasFile ? (
        <div className={styles.line}>
          <span className={styles.file} data-tip={displayPath(item.path)}>
            {baseName(item.path)}
            <span className={styles.where}> in Inbox</span>
          </span>
          <FileActions moduleId="inbox" outputId={outputId || undefined} path={item.path} />
          {item.kind === InboxKind.InboxVoice && text === "" ? (
            <Button size="sm" variant="ghost" icon="refresh-cw" disabled={!voiceReady} data-tip="Try to write down what was said again" onClick={() => void again()}>
              Transcribe
            </Button>
          ) : null}
        </div>
      ) : null}
      {text.trim() !== "" ? (
        <div className={styles.line}>
          <Button size="sm" variant="secondary" icon="copy" data-tip="Copy the text" onClick={() => void copy(text)}>
            Copy text
          </Button>
          <Button size="sm" variant="ghost" icon="download" data-tip="Save the text as a file somewhere you choose" onClick={() => void saveTextAs(text, `${stem}.txt`)}>
            Save a copy…
          </Button>
        </div>
      ) : null}
    </section>
  );
}
