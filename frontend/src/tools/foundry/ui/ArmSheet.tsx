/**
 * Arming a project (SPEC §4.2): one sheet that shows exactly what the approval covers: the folder, the branch items
 * commit to, the permission mode, the allow list and the commands. Arm saves the fields, asks the service for the
 * approval hash of what was saved, and confirms it. Editing any of these later disarms the project until approved again.
 */
import { useState } from "react";
import { Modal, TextArea, toast } from "@/components";
import { FoundryService, type FoundryProject } from "@/lib/api";
import { useDisplayPath } from "@/lib/displayPath";
import { useFoundry } from "@/foundry/state";
import { list } from "@/foundry/selectors";
import { useFoundryView } from "@/foundry/viewState";
import { act } from "./act";
import { Tablet } from "./kit";
import { ArgvEditor, ModeCards, defaultAllow, normalizeMode, type Mode } from "./ProjectParts";
import styles from "./sheets.module.css";

export function ArmSheet() {
  const id = useFoundryView((s) => s.armId);
  const project = useFoundry((s) => s.projects[id]);
  if (!id || !project) return null;
  return <ArmDialog key={project.id} project={project} />;
}

function ArmDialog({ project }: { project: FoundryProject }) {
  const close = () => useFoundryView.getState().setArmId("");
  const shown = useDisplayPath();
  const sc = project.scan;
  const [mode, setMode] = useState<Mode>(normalizeMode(project.mode));
  const test = list(project.testCmd).length ? list(project.testCmd) : list(sc.testCmd);
  const build = list(project.buildCmd).length ? list(project.buildCmd) : list(sc.buildCmd);
  const lint = list(project.lintCmd).length ? list(project.lintCmd) : list(sc.lintCmd);
  const [testCmd, setTest] = useState<string[]>(test);
  const [buildCmd, setBuild] = useState<string[]>(build);
  const [lintCmd, setLint] = useState<string[]>(lint);
  const [devCmd, setDev] = useState<string[]>(list(project.devCmd).length ? list(project.devCmd) : list(sc.devCmd));
  const [deployCmd, setDeploy] = useState<string[]>(list(project.deployCmd));
  const [allow, setAllow] = useState((list(project.allowBash).length ? list(project.allowBash) : defaultAllow(test, build, lint, list(sc.stack))).join("\n"));
  const [busy, setBusy] = useState(false);

  const arm = async () => {
    setBusy(true);
    const armed = await act("Couldn't arm the project", async () => {
      const draft: FoundryProject = {
        ...project,
        mode,
        allowBash: allow.split("\n").map((l) => l.trim()).filter(Boolean),
        testCmd,
        buildCmd,
        lintCmd,
        devCmd,
        deployCmd,
      };
      const saved = await FoundryService.SaveProject(draft);
      const hash = await FoundryService.ApprovalHash(saved);
      return FoundryService.ArmProject(saved.id, hash);
    });
    setBusy(false);
    if (!armed) return;
    useFoundry.getState().putProject(armed);
    toast({ tone: "success", title: `${armed.name} is armed`, duration: 3000 });
    close();
  };

  return (
    <Modal title={`Arm ${project.name}`} confirmLabel={busy ? "Arming…" : "Arm"} confirmDisabled={busy} onConfirm={() => void arm()} onClose={close} wide>
      <div className={styles.sheet}>
        <dl className={styles.facts}>
          <dt>Folder</dt>
          <dd className={styles.mono} data-tip={shown(project.path)}>
            {shown(project.path)}
          </dd>
          <dt>Branch</dt>
          <dd className={styles.mono}>{sc.branch || "(none yet)"}</dd>
        </dl>
        <section aria-label="Permission mode">
          <h3 className={styles.h}>Permission mode</h3>
          <ModeCards value={mode} onChange={setMode} />
        </section>
        {mode === "acceptEdits" && (
          <label className={styles.block}>
            <span className={styles.h}>Allowed commands (one per line)</span>
            <TextArea mono minRows={3} maxRows={8} aria-label="Allowed commands" value={allow} onChange={(e) => setAllow(e.target.value)} />
          </label>
        )}
        <section className={styles.cmds} aria-label="Commands">
          <h3 className={styles.h}>Commands</h3>
          <ArgvEditor label="Test" value={testCmd} onChange={setTest} placeholder="e.g. go test ./..." />
          <ArgvEditor label="Build" value={buildCmd} onChange={setBuild} />
          <ArgvEditor label="Lint" value={lintCmd} onChange={setLint} />
          <ArgvEditor label="Dev" value={devCmd} onChange={setDev} />
          <ArgvEditor label="Deploy" value={deployCmd} onChange={setDeploy} placeholder="none: items end with Mark done" />
        </section>
        <Tablet tone="sunstone">
          Agents run as you and can change any file in this folder. Foundry commits what they change to <code className={styles.mono}>{sc.branch || "the current branch"}</code>.
        </Tablet>
      </div>
    </Modal>
  );
}
