/** The item dialogs: confirm Deploy, Deploy anyway, and Abandon (keep or revert its commits, discard or keep its edits). */
import { useState } from "react";
import { ConfirmDialog, Modal, SegmentedControl } from "@/components";
import { FoundryService } from "@/lib/api";
import { useFoundry } from "@/foundry/state";
import { list } from "@/foundry/selectors";
import { useFoundryView } from "@/foundry/viewState";
import { act } from "./act";
import { formatArgv } from "./argv";
import { deployItem } from "./itemActions";
import styles from "./dialogs.module.css";

function AbandonDialog({ id }: { id: string }) {
  const item = useFoundry((s) => s.items[id]);
  const close = () => useFoundryView.getState().setAbandonId("");
  const [revert, setRevert] = useState<"keep" | "revert">("keep");
  const [discard, setDiscard] = useState<"keep" | "discard">("keep");
  if (!item) return null;
  const commits = list(item.commits).length;
  const touched = list(item.touched);
  const files = touched.length;
  const submit = async () => {
    close();
    await act("Couldn't abandon the item", () => FoundryService.Abandon(id, { revert: revert === "revert" && commits > 0, discard: discard === "discard" && files > 0 }));
  };
  return (
    <Modal title={`Abandon ${item.id}?`} confirmLabel="Abandon" onConfirm={() => void submit()} onClose={close}>
      <div className={styles.stack}>
        <p className={styles.lead}>Its runs are cancelled and its claims released. {item.title}</p>
        <div className={styles.choice}>
          <span className={styles.label} id="fd-ab-commits">
            Its commits ({commits})
          </span>
          <SegmentedControl
            aria-labelledby="fd-ab-commits"
            value={commits === 0 ? "keep" : revert}
            onChange={setRevert}
            options={[
              { value: "keep", label: "Keep its commits", tip: "Leave the commits in the branch's history" },
              { value: "revert", label: "Revert its commits", disabled: commits === 0, tip: commits === 0 ? "It made no commits" : "Add one commit that undoes them (nothing is rewritten)" },
            ]}
          />
        </div>
        <div className={styles.choice}>
          <span className={styles.label} id="fd-ab-files">
            Uncommitted edits ({files} {files === 1 ? "file" : "files"})
          </span>
          <SegmentedControl
            aria-labelledby="fd-ab-files"
            value={files === 0 ? "keep" : discard}
            onChange={setDiscard}
            options={[
              { value: "keep", label: "Keep them", tip: "Leave the files as they are in the working tree" },
              { value: "discard", label: "Discard these changes", disabled: files === 0, tip: files === 0 ? "It has no uncommitted edits" : "Restore only the files this item touched and nobody else claims" },
            ]}
          />
        </div>
        {files > 0 && (
          <ul className={styles.files} aria-label="Files this item touched">
            {touched.slice(0, 8).map((f) => (
              <li key={f}>{f}</li>
            ))}
            {files > 8 && <li>and {files - 8} more</li>}
          </ul>
        )}
      </div>
    </Modal>
  );
}

export function ItemDialogs() {
  const deployAsk = useFoundryView((s) => s.deployAsk);
  const anywayAsk = useFoundryView((s) => s.anywayAsk);
  const abandonId = useFoundryView((s) => s.abandonId);
  const setDeployAsk = useFoundryView((s) => s.setDeployAsk);
  const setAnywayAsk = useFoundryView((s) => s.setAnywayAsk);
  const deployItemRec = useFoundry((s) => s.items[deployAsk || anywayAsk]);
  const project = useFoundry((s) => (deployItemRec ? s.projects[deployItemRec.projectId] : undefined));
  const cmd = project ? formatArgv(list(project.deployCmd)) : "";
  return (
    <>
      <ConfirmDialog
        open={!!deployAsk && !!deployItemRec}
        title={`Deploy ${deployItemRec?.id ?? ""}?`}
        body={
          <div className={styles.stack}>
            <p className={styles.lead}>This runs the project's deploy command in its folder:</p>
            <code className={styles.cmd}>{cmd || "(no deploy command)"}</code>
          </div>
        }
        confirmLabel="Deploy"
        onCancel={() => setDeployAsk("")}
        onConfirm={() => {
          const id = deployAsk;
          setDeployAsk("");
          void deployItem(id, false);
        }}
      />
      <ConfirmDialog
        open={!!anywayAsk && !!deployItemRec}
        title="Deploy anyway?"
        tone="danger"
        body={
          <div className={styles.stack}>
            <p className={styles.lead}>Other items are still working in {project?.name ?? "this project"}. Their uncommitted files will be in what gets deployed.</p>
            {deployItemRec?.waiting && <p className={styles.dim}>{deployItemRec.waiting}</p>}
          </div>
        }
        confirmLabel="Deploy anyway"
        onCancel={() => setAnywayAsk("")}
        onConfirm={() => {
          const id = anywayAsk;
          setAnywayAsk("");
          void deployItem(id, true);
        }}
      />
      {abandonId && <AbandonDialog id={abandonId} />}
    </>
  );
}
