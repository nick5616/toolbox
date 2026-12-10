import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { TextArea } from "@/components/TextArea";
import { toast } from "@/components/toast";
import { FoundryService, FoundryStage, type FoundryItem } from "@/lib/api";
import { copyText } from "@/lib/copy";
import { useDisplayPath } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import { useFoundry } from "@/foundry/state";
import { ChecksCard } from "./ChecksCard";
import { approveBlocker, progress, sendBackBlocker } from "./checksLogic";
import { Chip, Empty, Tablet } from "./kit";
import styles from "./checks.module.css";
import { SEND_BACK_EVENT, takeSendBack } from "./keys";

/** An argv as one command line a person could paste. */
export function commandLine(argv: readonly string[]): string {
  return argv.map((a) => (a === "" || /[\s"'`$&|<>()*?;]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(" ");
}

function Summary({ item }: { item: FoundryItem }) {
  const project = useFoundry((s) => s.projects[item.projectId]);
  const display = useDisplayPath();
  const acceptance = item.spec?.acceptance ?? [];
  const critic = item.critic ?? [];
  const dev = project?.devCmd ?? [];
  const must = critic.filter((f) => f.must);
  const notes = critic.filter((f) => !f.must);
  return (
    <div className={styles.summary}>
      {item.summary && (
        <Tablet tone="aether" title="What was built">
          <p className={styles.prose}>{item.summary}</p>
        </Tablet>
      )}
      {acceptance.length > 0 && (
        <section className={styles.block} aria-label="Acceptance criteria">
          <h3 className={styles.blockTitle}>Acceptance</h3>
          <ul className={styles.criteria}>
            {acceptance.map((a) => (
              <li key={a.id}>
                <Chip tone={a.automated ? "verdigris" : "plain"} title={a.automated ? "A test proves this" : "Not covered by a test: check it yourself"}>
                  {a.id}
                  {a.automated ? " · tested" : ""}
                </Chip>
                <span>{a.text}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {critic.length > 0 && (
        <section className={styles.block} aria-label="Critic's notes">
          <h3 className={styles.blockTitle}>The critic noticed</h3>
          <ul className={styles.critic}>
            {[...must, ...notes].map((f, i) => (
              <li key={i} data-must={f.must || undefined}>
                <Chip tone={f.must ? "ember" : "sunstone"}>{f.must ? "must fix" : "note"}</Chip>
                <span>
                  {f.file && <code className={styles.file}>{f.file}</code>} {f.text}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {dev.length > 0 && project && (
        <section className={styles.block} aria-label="Run it">
          <h3 className={styles.blockTitle}>Run it</h3>
          <div className={styles.runIt}>
            <code className={styles.cmd} title={display(project.path)}>
              {commandLine(dev)}
            </code>
            <Button
              size="sm"
              icon="external-link"
              onClick={() =>
                void FoundryService.RunDev(project.id).catch((e: unknown) =>
                  toast({ title: "Couldn't start it", description: toAppError(e).message, tone: "danger" }),
                )
              }
            >
              Run it
            </Button>
            <Button size="sm" icon="copy" onClick={() => void copyText(commandLine(dev), { what: "the command" })}>
              Copy
            </Button>
          </div>
          <p className={styles.hint}>Opens in a terminal in {project.name}, so you can try the change yourself.</p>
        </section>
      )}
    </div>
  );
}

/** The your-check gate (SPEC §9.4). Read-only outside the your-check stage. */
export function ChecksTab({ item }: { item: FoundryItem }) {
  const editable = item.stage === FoundryStage.StageYourCheck;
  const checks = item.checks ?? [];
  const [general, setGeneral] = useState("");
  const [busy, setBusy] = useState<"" | "approve" | "back">("");
  const generalRef = useRef<HTMLTextAreaElement>(null);

  // "Send back" elsewhere in Foundry asks for the general note.
  useEffect(() => {
    const onSendBack = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string } | undefined>).detail?.id;
      if (id && id !== item.id) return;
      takeSendBack(item.id);
      generalRef.current?.scrollIntoView?.({ block: "center" });
      generalRef.current?.focus();
    };
    window.addEventListener(SEND_BACK_EVENT, onSendBack);
    return () => window.removeEventListener(SEND_BACK_EVENT, onSendBack);
  }, [item.id]);
  // "S" pressed before this tab mounted or its note box existed.
  useEffect(() => {
    if (generalRef.current && takeSendBack(item.id)) {
      generalRef.current.scrollIntoView?.({ block: "center" });
      generalRef.current.focus();
    }
  });

  const p = progress(checks);
  const approveWhy = approveBlocker(checks);
  const backWhy = sendBackBlocker(checks, general);

  const run = async (kind: "approve" | "back", fn: () => Promise<void>) => {
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      toast({ title: kind === "approve" ? "Couldn't approve" : "Couldn't send it back", description: toAppError(e).message, tone: "danger" });
    } finally {
      setBusy("");
    }
  };

  return (
    <div className={styles.root}>
      <div className={styles.scroll}>
        <Summary item={item} />
        {checks.length === 0 ? (
          <Empty title={editable ? "Nothing to try by hand" : "No checks for this item"}>
            {editable && <p className={styles.hint}>The spec had no manual tests. Approve when you're happy with the changes.</p>}
          </Empty>
        ) : (
          <ol className={styles.cards} aria-label="Manual tests">
            {checks.map((c) => (
              <ChecksCard key={c.id} item={item} card={c} editable={editable} />
            ))}
          </ol>
        )}
      </div>
      {editable && (
        <footer className={styles.footer}>
          <TextArea
            ref={generalRef}
            minRows={1}
            maxRows={4}
            aria-label="General note"
            placeholder="A general note for the rework (optional when a card is marked Doesn't work)"
            value={general}
            onChange={(e) => setGeneral(e.target.value)}
          />
          <div className={styles.footerRow}>
            <span className={styles.progress} role="status">
              {p.marked} of {p.total} marked{p.broken > 0 ? ` · ${p.broken} broken` : ""}
            </span>
            <Button
              variant="secondary"
              icon="rotate-ccw"
              loading={busy === "back"}
              disabled={backWhy !== "" || busy !== ""}
              title={backWhy || "Send it back with your notes; Sonnet reworks it"}
              onClick={() => void run("back", () => FoundryService.SendBackCheck(item.id, general.trim()))}
            >
              Send back
            </Button>
            <Button
              variant="primary"
              icon="check"
              loading={busy === "approve"}
              disabled={approveWhy !== "" || busy !== ""}
              title={approveWhy || "Everything is checked: the item is ready to deploy"}
              onClick={() => void run("approve", () => FoundryService.ApproveCheck(item.id))}
            >
              Approve
            </Button>
          </div>
        </footer>
      )}
    </div>
  );
}
