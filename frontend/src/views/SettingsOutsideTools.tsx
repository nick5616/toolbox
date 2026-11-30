import { useCallback, useEffect, useState } from "react";
import { Badge, Banner, Button, ConfirmDialog, Field, Icon, Modal, PathText, Section, Switch, TextArea, toast, type BadgeTone } from "@/components";
import { OUTSIDE_SETTINGS_ANCHOR } from "@/blocks/outside-options";
import { FilesService, OutsideService, type OutsideCandidate, type OutsideToolInfo } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import styles from "./SettingsOutsideTools.module.css";

function fail(e: unknown): void {
  const err = toAppError(e);
  toast({ tone: "danger", title: err.message, description: err.hint });
}

const KIND_LABEL: Record<string, string> = { launch: "Opens a program", command: "Runs a command", protocol: "Runs with progress and results" };

/** The line every consent card ends with: Toolbox can't make an outside tool safe. */
export const RUNS_AS_YOU = "It runs as you, with your rights; Toolbox can't sandbox it.";

export const STARTER_MANIFEST = `{
  "v": 1,
  "id": "my-tool",
  "name": "My tool",
  "tagline": "What it does, in a few words",
  "icon": "box",
  "category": "utility",
  "kind": "command",
  "accepts": { "extensions": [".wav"], "perFile": true },
  "outputSubdir": "My tool",
  "run": ["{tool_dir}/my-tool.exe", "--in", "{input}", "--out", "{output_dir}"]
}
`;

interface StatusChip {
  label: string;
  tone: BadgeTone;
  tip: string;
}

/** How a tool's status reads in the list. */
export function statusChip(t: Pick<OutsideToolInfo, "status" | "message" | "enabled">): StatusChip {
  switch (t.status) {
    case "ready":
      return { label: "Ready", tone: "ok", tip: "Its checks pass and its command is approved" };
    case "not-set-up":
      return { label: "Not set up", tone: "warn", tip: t.message || "One of its checks failed" };
    case "needs-approval":
      return { label: "Needs approval", tone: "warn", tip: "Its command changed or was never approved; it won't run until you approve it" };
    case "disabled":
      return { label: "Disabled", tone: "neutral", tip: "Turned off: it isn't in the sidebar or the pipeline steps" };
    case "invalid":
      return { label: "Invalid manifest", tone: "danger", tip: t.message || "Its manifest can't be read" };
    default:
      return { label: t.enabled ? "Not checked yet" : "Disabled", tone: "neutral", tip: "Press Check now to run its checks" };
  }
}

/** What the user is agreeing to: the exact command words, the folder and the checks. */
export function ConsentCard({ candidate }: { candidate: OutsideCandidate }) {
  const command = candidate.command ?? [];
  const launch = candidate.launch ?? [];
  const checks = candidate.checks ?? [];
  return (
    <div className={styles.consent} aria-label="What you are adding">
      <div className={styles.consentHead}>
        <span className={styles.name}>{candidate.name || candidate.id}</span>
        <Badge>{KIND_LABEL[candidate.kind] ?? candidate.kind}</Badge>
      </div>
      <dl className={styles.facts}>
        <dt>Folder</dt>
        <dd>
          <PathText path={candidate.dir} />
        </dd>
        {command.length > 0 && (
          <>
            <dt>Runs</dt>
            <dd>
              <ol className={styles.argv} aria-label="Command">
                {command.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ol>
            </dd>
          </>
        )}
        {launch.length > 0 && (
          <>
            <dt>Opens</dt>
            <dd>
              <ol className={styles.argv} aria-label="Launch command">
                {launch.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ol>
            </dd>
          </>
        )}
        {candidate.cwd !== "" && (
          <>
            <dt>Working folder</dt>
            <dd>
              <PathText path={candidate.cwd} />
            </dd>
          </>
        )}
      </dl>
      {checks.length > 0 && (
        <ul className={styles.checks} aria-label="Checks">
          {checks.map((c, i) => (
            <li key={i} className={c.ok ? styles.checkOk : styles.checkBad}>
              <Icon name={c.ok ? "check" : "x"} size={12} />
              <span>
                {c.ok ? c.message || "Found" : c.message}
                {!c.ok && c.hint ? ` — ${c.hint}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.warning}>{RUNS_AS_YOU}</p>
    </div>
  );
}

type Review =
  | { kind: "add"; candidate: OutsideCandidate; source: string; manifest: string }
  | { kind: "approve"; tool: OutsideToolInfo; candidate: OutsideCandidate }
  | { kind: "relocate"; tool: OutsideToolInfo; candidate: OutsideCandidate };

/** Settings → Outside tools (Phase 24, SPEC §5.4). */
export function SettingsOutsideTools() {
  const [tools, setTools] = useState<OutsideToolInfo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [writing, setWriting] = useState(false);
  const [manifestDir, setManifestDir] = useState("");
  const [manifestText, setManifestText] = useState(STARTER_MANIFEST);
  const [problem, setProblem] = useState("");
  const [showing, setShowing] = useState<{ name: string; text: string } | null>(null);
  const [removing, setRemoving] = useState<OutsideToolInfo | null>(null);
  const [deleteData, setDeleteData] = useState(false);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      setTools((await OutsideService.List()) ?? []);
    } catch {
      /* the list is a background load: an empty list says enough, and Add still works */
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const replace = (t: OutsideToolInfo) => setTools((list) => list.map((x) => (x.id === t.id ? t : x)));

  const pickAndInspect = async () => {
    try {
      const dir = await FilesService.PickFolder("Choose the tool's folder");
      if (!dir) return;
      const candidate = await OutsideService.Inspect(dir);
      setReview({ kind: "add", candidate, source: candidate.source || "folder", manifest: "" });
    } catch (e) {
      fail(e);
    }
  };

  const pickManifestDir = async () => {
    try {
      const dir = await FilesService.PickFolder("Choose the tool's folder");
      if (dir) setManifestDir(dir);
    } catch (e) {
      fail(e);
    }
  };

  const reviewManifest = async () => {
    setBusy(true);
    setProblem("");
    try {
      const candidate = await OutsideService.InspectManifest(manifestDir, manifestText);
      setWriting(false);
      setReview({ kind: "add", candidate, source: "file", manifest: manifestText });
    } catch (e) {
      setProblem(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const check = async (t: OutsideToolInfo) => {
    try {
      replace(await OutsideService.Check(t.id));
    } catch (e) {
      fail(e);
    }
  };

  const showManifest = async (t: OutsideToolInfo) => {
    try {
      setShowing({ name: t.name, text: await OutsideService.Manifest(t.id) });
    } catch (e) {
      fail(e);
    }
  };

  const changeFolder = async (t: OutsideToolInfo) => {
    try {
      const dir = await FilesService.PickFolder(`Choose ${t.name}'s folder`);
      if (!dir) return;
      const candidate = await OutsideService.Relocate(t.id, dir);
      setReview({ kind: "relocate", tool: t, candidate });
    } catch (e) {
      fail(e);
    }
  };

  const startApprove = async (t: OutsideToolInfo) => {
    try {
      const candidate = await OutsideService.Inspect(t.dir);
      setReview({ kind: "approve", tool: t, candidate });
    } catch (e) {
      fail(e);
    }
  };

  const toggle = async (t: OutsideToolInfo) => {
    try {
      replace(await OutsideService.SetEnabled(t.id, !t.enabled));
    } catch (e) {
      fail(e);
    }
  };

  const confirmReview = async () => {
    if (!review) return;
    setBusy(true);
    try {
      if (review.kind === "add") {
        const added = await OutsideService.Add({ dir: review.candidate.dir, source: review.source, manifest: review.manifest, hash: review.candidate.hash });
        toast({ tone: "success", title: `Added ${added.name}` });
      } else {
        const t = await OutsideService.Approve(review.tool.id, review.candidate.hash);
        toast({ tone: "success", title: `Approved ${t.name}` });
      }
      setReview(null);
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!removing) return;
    const t = removing;
    setRemoving(null);
    try {
      await OutsideService.Remove(t.id, deleteData);
      toast({ tone: "success", title: `Removed ${t.name}` });
      await reload();
    } catch (e) {
      fail(e);
    }
  };

  // A review that can't be approved: an add with a problem. An approval or a move needs a hash to send back.
  const reviewBlocked = review === null ? true : review.kind === "add" ? review.candidate.problem !== "" || review.candidate.hash === "" : review.candidate.hash === "";
  const reviewProblem = review === null ? "" : review.kind === "add" ? review.candidate.problem : review.candidate.hash === "" ? review.candidate.problem || "Toolbox can't read this tool's commands" : "";
  const reviewTitle = review?.kind === "add" ? "Add this tool?" : review?.kind === "relocate" ? `Move ${review.tool.name} to this folder?` : review ? `Approve ${review.tool.name}?` : "";
  const reviewConfirm = review?.kind === "add" ? "Add" : "Approve";

  return (
    <div id={OUTSIDE_SETTINGS_ANCHOR}>
      <Section
        label="Outside tools"
        tip="Programs you added to Toolbox: they get a sidebar entry, a pipeline step and a place in the Library"
        action={
          <span className={styles.actions}>
            <Button size="sm" variant="secondary" icon="plus" data-tip="Choose a folder with a program Toolbox should offer as a tool" onClick={() => void pickAndInspect()}>
              Add a tool…
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-tip="Describe a program yourself with a small manifest"
              onClick={() => {
                setProblem("");
                setWriting(true);
              }}
            >
              Write a manifest…
            </Button>
          </span>
        }
      >
        {loaded && tools.length === 0 ? (
          <p className={styles.note}>Outside tools are programs of your own that Toolbox can open, run on your files and use in pipelines. Nothing runs until you add it and approve exactly what it will run.</p>
        ) : (
          <ul className={styles.list} aria-label="Outside tools">
            {tools.map((t) => {
              const chip = statusChip(t);
              return (
                <li key={t.id} className={styles.row} data-testid={`outside-row-${t.id}`}>
                  <div className={styles.head}>
                    <Icon name={t.icon || "box"} size={14} className={styles.icon} />
                    <span className={styles.name}>{t.name || t.id}</span>
                    <Badge>{KIND_LABEL[t.kind] ?? t.kind}</Badge>
                    <Badge tone={chip.tone} tip={chip.tip}>
                      {chip.label}
                    </Badge>
                  </div>
                  {t.dir && <PathText path={t.dir} />}
                  {(t.status === "not-set-up" || t.status === "invalid") && t.message !== "" && (
                    <p className={t.status === "invalid" ? styles.problem : styles.note}>
                      {t.message}
                      {t.hint ? ` ${t.hint}` : ""}
                    </p>
                  )}
                  <div className={styles.buttons}>
                    {t.status === "needs-approval" && (
                      <Button size="sm" variant="primary" data-tip="See exactly what it will run, then approve it" onClick={() => void startApprove(t)}>
                        Approve
                      </Button>
                    )}
                    {t.status !== "invalid" && (
                      <Button size="sm" variant="secondary" icon="refresh-cw" data-tip="Run its checks again" onClick={() => void check(t)}>
                        Check now
                      </Button>
                    )}
                    {t.status !== "invalid" && (
                      <Button size="sm" variant="ghost" data-tip="Read the manifest that describes this tool" onClick={() => void showManifest(t)}>
                        Show manifest
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" data-tip="Point this tool at another folder; you approve its command again" onClick={() => void changeFolder(t)}>
                      Change folder…
                    </Button>
                    {t.status !== "invalid" && t.status !== "needs-approval" && (
                      <Button size="sm" variant="ghost" data-tip={t.enabled ? "Hide it from the sidebar and the pipeline steps; its settings are kept" : "Show it again"} onClick={() => void toggle(t)}>
                        {t.enabled ? "Disable" : "Enable"}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      data-tip="Take it out of Toolbox; the program itself is never deleted"
                      onClick={() => {
                        setDeleteData(false);
                        setRemoving(t);
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {review && (
        <Modal title={reviewTitle} confirmLabel={busy ? "Working…" : reviewConfirm} confirmDisabled={reviewBlocked || busy} onConfirm={() => void confirmReview()} onClose={() => setReview(null)} wide>
          {reviewProblem !== "" && <Banner tone="danger">{reviewProblem}</Banner>}
          <ConsentCard candidate={review.candidate} />
        </Modal>
      )}

      {writing && (
        <Modal title="Write a manifest" confirmLabel={busy ? "Checking…" : "Review"} confirmDisabled={busy || manifestDir === "" || manifestText.trim() === ""} onConfirm={() => void reviewManifest()} onClose={() => setWriting(false)} wide>
          <div className={styles.form}>
            <Field label="Tool folder">
              {(c) => (
                <span className={styles.pathRow}>
                  {manifestDir ? <PathText path={manifestDir} /> : <span id={c.id} className={styles.note}>None chosen</span>}
                  <Button size="sm" variant="secondary" icon="folder-open" data-tip="Choose the folder the tool lives in" onClick={() => void pickManifestDir()}>
                    Choose…
                  </Button>
                </span>
              )}
            </Field>
            <Field label="Manifest (JSON)" hint="Commands are lists of words, never a shell line. {tool_dir}, {input}, {inputs} and {output_dir} are filled in by Toolbox.">
              {(c) => <TextArea id={c.id} aria-describedby={c["aria-describedby"]} mono minRows={10} maxRows={18} value={manifestText} onChange={(e) => setManifestText(e.target.value)} />}
            </Field>
            {problem !== "" && <Banner tone="danger">{problem}</Banner>}
          </div>
        </Modal>
      )}

      {showing && (
        <Modal title={`${showing.name} manifest`} onClose={() => setShowing(null)} wide>
          <TextArea aria-label="Manifest" mono readOnly minRows={8} maxRows={20} value={showing.text} />
        </Modal>
      )}

      <ConfirmDialog
        open={removing !== null}
        tone="danger"
        title={`Remove ${removing?.name ?? "this tool"}?`}
        body={
          <div className={styles.form}>
            <span>It leaves the sidebar and the pipeline steps. The program itself is never deleted.</span>
            <Switch checked={deleteData} onChange={setDeleteData} label="Also delete its data" tip="Delete what Toolbox keeps for this tool: its adapter files and working data. Your results in the Library stay." />
          </div>
        }
        confirmLabel="Remove"
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
