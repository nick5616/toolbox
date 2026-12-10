/**
 * A project's sheet (SPEC §8.2 Reliquary): what the scan found (stack, branch, uncommitted files, commands), the
 * permission mode (prominent), Arm / Disarm, the deploy command, whether specs are committed in the repo, how many
 * build runs may work here at once, and Open shell. Initialise git for a folder that isn't a repo.
 */
import { useState } from "react";
import { Button, Modal, Stepper, Switch, toast } from "@/components";
import { FoundryService, type FoundryProject } from "@/lib/api";
import { useDisplayPath } from "@/lib/displayPath";
import { useFoundry } from "@/foundry/state";
import { list } from "@/foundry/selectors";
import { useFoundryView } from "@/foundry/viewState";
import { act } from "./act";
import { formatArgv } from "./argv";
import { Chip } from "./kit";
import { ArgvEditor, MODES, normalizeMode } from "./ProjectParts";
import styles from "./sheets.module.css";

export function ProjectSheet() {
  const id = useFoundryView((s) => s.projectId);
  const project = useFoundry((s) => s.projects[id]);
  if (!id || !project) return null;
  return <ProjectDialog key={project.id} project={project} />;
}

/** The project's own command, else what the scan suggests. */
function pick(own: string[] | null, suggested: string[] | null): string[] {
  return list(own).length ? list(own) : list(suggested);
}

function Cmd({ label, argv }: { label: string; argv: string[] }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className={styles.mono}>{argv.length ? formatArgv(argv) : <span className={styles.dim}>not set</span>}</dd>
    </>
  );
}

function ProjectDialog({ project }: { project: FoundryProject }) {
  const close = () => useFoundryView.getState().setProjectId("");
  const shown = useDisplayPath();
  const sc = project.scan;
  const [deploy, setDeploy] = useState<string[]>(list(project.deployCmd));
  const [inRepo, setInRepo] = useState(project.specInRepo);
  const [parallel, setParallel] = useState(project.parallel || 2);
  const mode = MODES.find((m) => m.id === normalizeMode(project.mode)) ?? MODES[0]!;
  const deployChanged = formatArgv(deploy) !== formatArgv(list(project.deployCmd));

  const save = async () => {
    const saved = await act("Couldn't save the project", () => FoundryService.SaveProject({ ...project, deployCmd: deploy, specInRepo: inRepo, parallel }));
    if (!saved) return;
    useFoundry.getState().putProject(saved);
    close();
  };
  const openShell = async () => {
    const ptyId = await act("Couldn't open a shell", () => FoundryService.OpenShell(project.id, 100, 28));
    if (!ptyId) return;
    useFoundryView.getState().setShell({ projectId: project.id, ptyId });
    const { selected, select } = useFoundry.getState();
    if (selected) select(selected, "terminal");
    toast({ title: "Shell opened", description: `In ${project.name}`, duration: 3000 });
  };
  const disarm = async () => {
    const p = await act("Couldn't disarm the project", () => FoundryService.DisarmProject(project.id));
    if (p) useFoundry.getState().putProject(p);
  };
  const initGit = async () => {
    const p = await act("Couldn't initialise git", () => FoundryService.InitGit(project.id));
    if (p) useFoundry.getState().putProject(p);
  };

  return (
    <Modal title={project.name} confirmLabel="Save" onConfirm={() => void save()} onClose={close} wide>
      <div className={styles.sheet}>
        <dl className={styles.facts}>
          <dt>Folder</dt>
          <dd className={styles.mono} data-tip={shown(project.path)}>
            {shown(project.path)}
          </dd>
          {sc.isGit ? (
            <>
              <dt>Branch</dt>
              <dd className={styles.mono}>
                {sc.branch || "(none yet)"}
                {sc.dirty > 0 && <span className={styles.dim}> · {sc.dirty} uncommitted {sc.dirty === 1 ? "file" : "files"}</span>}
              </dd>
            </>
          ) : (
            <>
              <dt>Git</dt>
              <dd>
                Not a git repo.{" "}
                <Button size="sm" variant="secondary" data-tip="Runs git init in this folder and nothing else" onClick={() => void initGit()}>
                  Initialise git
                </Button>
              </dd>
            </>
          )}
          {list(sc.stack).length > 0 && (
            <>
              <dt>Stack</dt>
              <dd className={styles.chipRow}>
                {list(sc.stack).map((s) => (
                  <Chip key={s}>{s}</Chip>
                ))}
              </dd>
            </>
          )}
          <Cmd label="Test" argv={pick(project.testCmd, sc.testCmd)} />
          <Cmd label="Build" argv={pick(project.buildCmd, sc.buildCmd)} />
          <Cmd label="Lint" argv={pick(project.lintCmd, sc.lintCmd)} />
        </dl>

        <section className={styles.modeBox} aria-label="Permission mode" data-armed={project.armed}>
          <div>
            <span className={styles.h}>Permission mode</span>
            <p className={styles.modeBig}>
              {mode.name} <span className={styles.dim}>· {mode.line}</span>
            </p>
          </div>
          {project.armed ? (
            <Button size="sm" variant="secondary" data-tip="Foundry may no longer write here until you arm it again" onClick={() => void disarm()}>
              Disarm
            </Button>
          ) : (
            <Button size="sm" variant="primary" icon="shield-check" disabled={!sc.isGit} data-tip={sc.isGit ? "Choose what Foundry may do here, then arm it" : "Initialise git first"} onClick={() => useFoundryView.getState().setArmId(project.id)}>
              Arm…
            </Button>
          )}
        </section>
        {project.armed && (
          <Button size="sm" variant="ghost" data-tip="Change the mode, the allow list or the commands (asks for approval again)" onClick={() => useFoundryView.getState().setArmId(project.id)}>
            Review what it may do…
          </Button>
        )}

        <ArgvEditor label="Deploy command" value={deploy} onChange={setDeploy} placeholder="none: items end with Mark done" />
        {project.armed && deployChanged && <p className={styles.warn}>Changing the deploy command disarms this project. Arm it again to carry on.</p>}

        <div className={styles.toggles}>
          <Switch checked={inRepo} onChange={setInRepo} label="Commit approved specs in the repo" tip="Writes docs/foundry/F-n-<slug>.md when you approve a spec" />
          <label className={styles.stepper}>
            <span>Runs at once</span>
            <Stepper value={parallel} min={1} max={6} onChange={setParallel} aria-label="Runs at once in this project" />
          </label>
        </div>

        <div className={styles.footerRow}>
          <Button size="sm" variant="secondary" icon="square-terminal" disabled={project.missing} data-tip="Open a terminal in the project's folder" onClick={() => void openShell()}>
            Open shell
          </Button>
          <Button size="sm" variant="secondary" icon="refresh-cw" data-tip="Read the repo again (no AI, no tokens)" onClick={() => void act("Couldn't rescan", () => FoundryService.Rescan(project.id))}>
            Rescan
          </Button>
        </div>
      </div>
    </Modal>
  );
}
