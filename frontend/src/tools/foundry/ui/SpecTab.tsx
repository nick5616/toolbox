/**
 * The Spec tab (SPEC §9.1-9.2): read a spec, pin notes to it, answer Opus's questions, edit it,
 * compare versions, then approve it or send it back.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Banner, Button, Select } from "@/components";
import { diffMarkdown } from "@/foundry/md/blockdiff";
import { Markdown } from "@/foundry/md/Markdown";
import { useFoundry } from "@/foundry/state";
import { FoundryService, FoundryStage, LibraryService, type FoundryItem, type FoundrySpec } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { displayPath } from "@/lib/displayPath";
import { CriteriaList, ManualTests } from "./SpecCards";
import { NoteEditor, NoteStack, type NoteView } from "./SpecNotes";
import { clearDraft, clip, draftKey, getDraft, nSpec, notesForSendBack, putDraft, type Draft, type NSpec } from "./specDraft";
import { Chip, Empty, Tablet } from "./kit";
import styles from "./SpecTab.module.css";
import { SEND_BACK_EVENT, takeSendBack } from "./keys";

const BY_LABEL: Record<string, string> = { opus: "Opus", sonnet: "Sonnet", you: "you" };

const norm = (p: string) => p.trim().replace(/\\/g, "/").replace(/^\.\//, "");

function fileName(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

export function SpecTab({ item }: { item: FoundryItem }) {
  const latest = item.spec;
  if (!latest) return <NoSpec item={item} />;
  return <SpecReview item={item} latest={latest} />;
}

function NoSpec({ item }: { item: FoundryItem }) {
  if (item.stage === FoundryStage.StageSpeccing) {
    return (
      <div className={styles.pulse} role="status">
        <Empty title={item.quick ? "Sonnet is writing the spec…" : "Opus is writing the spec…"}>The spec appears here when it is ready.</Empty>
      </div>
    );
  }
  if (item.stage === FoundryStage.StageQueued) return <Empty title="Queued">The spec is written when this item reaches the front of the queue.</Empty>;
  return <Empty title="No spec">This item has no spec.</Empty>;
}

function SpecReview({ item, latest: rawLatest }: { item: FoundryItem; latest: FoundrySpec }) {
  const latest = useMemo(() => nSpec(rawLatest), [rawLatest]);
  const project = useFoundry((s) => s.projects[item.projectId]);
  const [versions, setVersions] = useState<NSpec[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [compare, setCompare] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [savedPath, setSavedPath] = useState("");
  const [pinning, setPinning] = useState<{ anchor: string; quote: string } | null>(null);
  const [, bump] = useState(0);
  const generalRef = useRef<HTMLTextAreaElement>(null);

  // every version, for the picker and "What changed"
  useEffect(() => {
    let live = true;
    void FoundryService.SpecVersions(item.id)
      .then((list) => {
        if (live) setVersions((list ?? []).map(nSpec));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [item.id, latest.version]);

  const sel = selected ?? latest.version;
  const spec = useMemo(() => (sel === latest.version ? latest : (versions.find((v) => v.version === sel) ?? latest)), [sel, latest, versions]);
  const isLatest = spec.version === latest.version;
  const atGate = item.stage === FoundryStage.StageSpecReview;
  const canReview = atGate && isLatest;
  const key = draftKey(item.id, spec.version);
  const draft = getDraft(key);

  const update = useCallback(
    (fn: (d: Draft) => Draft) => {
      putDraft(key, fn(getDraft(key)));
      bump((n) => n + 1);
    },
    [key],
  );

  // leaving a version drops the open note box; the saved drafts stay
  useEffect(() => {
    setPinning(null);
    setEditing(false);
    setError("");
  }, [key]);

  // "Send back" from elsewhere in Foundry: put the cursor in the general note
  useEffect(() => {
    const onSendBack = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string } | undefined>).detail?.id;
      const el = generalRef.current;
      if (!el || (id && id !== item.id)) return;
      takeSendBack(item.id);
      el.scrollIntoView?.({ block: "center" });
      el.focus();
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

  const prev = useMemo(() => {
    const older = versions.filter((v) => v.version < spec.version);
    return older.length ? older.reduce((a, b) => (b.version > a.version ? b : a)) : undefined;
  }, [versions, spec.version]);
  const diff = useMemo(() => (compare && prev ? diffMarkdown(prev.markdown, spec.markdown) : undefined), [compare, prev, spec.markdown]);

  const dirty = project?.scan.dirtyFiles ?? [];
  const specFiles = spec.files;
  const knownFiles = useMemo(() => [...specFiles, ...dirty], [specFiles, dirty]);
  const dirtyHit = useMemo(() => {
    const set = new Set(dirty.map(norm));
    return specFiles.filter((f) => set.has(norm(f)));
  }, [specFiles, dirty]);

  const savedNotes = canReview ? draft.notes : [];
  const pinned = useMemo(() => {
    const s = new Set<string>(savedNotes.map((n) => n.anchor));
    if (!canReview) for (const n of spec.notes) s.add(n.anchor);
    if (pinning) s.add(pinning.anchor);
    return s;
  }, [savedNotes, canReview, spec.notes, pinning]);

  const onPin = useCallback((anchor: string, quote: string) => setPinning({ anchor, quote }), []);

  const notesAt = (anchor: string) => {
    const views: NoteView[] = canReview ? draft.notes.filter((n) => n.anchor === anchor).map((n) => ({ key: n.id, text: n.text })) : spec.notes.filter((n) => n.anchor === anchor).map((n, i) => ({ key: i, text: n.text }));
    const open = canReview && pinning?.anchor === anchor;
    if (views.length === 0 && !open) return null;
    return (
      <div className={styles.margin}>
        <NoteStack notes={views} onRemove={canReview ? (k) => update((d) => ({ ...d, notes: d.notes.filter((n) => n.id !== k) })) : undefined} />
        {open && pinning && (
          <NoteEditor
            onCancel={() => setPinning(null)}
            onSave={(text) => {
              update((d) => ({ ...d, notes: [...d.notes, { id: d.nextId, anchor: pinning.anchor, quote: clip(pinning.quote), text }], nextId: d.nextId + 1 }));
              setPinning(null);
            }}
          />
        )}
      </div>
    );
  };

  const sendNotes = notesForSendBack(draft, spec);
  const totalNotes = canReview ? sendNotes.length : spec.notes.length;

  const fail = (e: unknown) => setError(toAppError(e).message);

  async function approve() {
    setBusy("approve");
    setError("");
    try {
      await FoundryService.ApproveSpec(item.id, spec.version);
      clearDraft(key);
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }

  async function sendBack() {
    setBusy("send");
    setError("");
    try {
      await FoundryService.SendBackSpec(item.id, notesForSendBack(getDraft(key), spec));
      clearDraft(key);
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }

  async function saveEdit() {
    setBusy("edit");
    setError("");
    try {
      const next = await FoundryService.SaveSpecEdit(item.id, editText, spec.acceptance, spec.manualTests);
      useFoundry.getState().putItem(next);
      setEditing(false);
      setSelected(null);
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }

  async function exportCopy() {
    setError("");
    try {
      const path = await FoundryService.ExportSpec(item.id, spec.version);
      if (path) setSavedPath(path);
    } catch (e) {
      fail(e);
    }
  }

  function copyMarkdown() {
    void navigator.clipboard
      ?.writeText(spec.markdown)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  }

  const versionOptions = useMemo(() => {
    const nums = new Set<number>([latest.version, ...versions.map((v) => v.version)]);
    return [...nums]
      .sort((a, b) => a - b)
      .map((n) => ({ value: String(n), label: n === latest.version ? `v${n} (current)` : `v${n}` }));
  }, [latest.version, versions]);

  const approveBlock = !canReview ? (isLatest ? "This spec is not waiting for review." : "Open the current version to approve it.") : editing ? "Save or discard your edit first." : "";
  const sendBlock = approveBlock || (sendNotes.length === 0 ? "Add a note or answer a question first." : "");

  const answered = (i: number) => (canReview ? (draft.answers[i] ?? "") : (spec.notes.find((n) => n.anchor === `Q${i + 1}`)?.text ?? ""));

  return (
    <div className={styles.root} data-version={spec.version}>
      <div className={styles.barWrap}>
        <div className={styles.bar} role="toolbar" aria-label="Spec">
          <span className={styles.fixed}>
            <Select<string> size="sm" aria-label="Spec version" value={String(spec.version)} options={versionOptions} onChange={(v) => setSelected(Number(v) === latest.version ? null : Number(v))} />
          </span>
          {spec.size && (
            <Chip tone="ichor" title="Size">
              {spec.size.toUpperCase()}
            </Chip>
          )}
          {specFiles.length > 0 && (
            <Chip title={specFiles.join("\n")}>
              {specFiles.length} {specFiles.length === 1 ? "file" : "files"}
            </Chip>
          )}
          <Chip title="Who wrote this version">by {BY_LABEL[spec.by] ?? (spec.by || "Opus")}</Chip>
          <span className={styles.spacer} />
          {isLatest && atGate && (
            <Button size="sm" icon="pencil" collapsible aria-pressed={editing} onClick={() => (editing ? setEditing(false) : (setEditText(spec.markdown), setEditing(true)))}>
              {editing ? "Discard edit" : "Edit"}
            </Button>
          )}
          <Button size="sm" icon="diff" collapsible aria-pressed={compare} disabled={!prev} title={prev ? undefined : "There is no earlier version"} onClick={() => setCompare((c) => !c)}>
            What changed
          </Button>
          <Button size="sm" icon={copied ? "check" : "copy"} collapsible onClick={copyMarkdown}>
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button size="sm" icon="download" collapsible onClick={() => void exportCopy()}>
            Save a copy…
          </Button>
        </div>
      </div>

      <div className={styles.scroll}>
        <div className={styles.page}>
          {error && (
            <Banner tone="danger" title="That didn't work">
              {error}
            </Banner>
          )}
          {savedPath && (
            <div className={styles.saved} role="status">
              <span>Saved a copy as</span>
              <strong title={displayPath(savedPath)}>{fileName(savedPath)}</strong>
              <Button size="sm" variant="ghost" icon="folder-open" onClick={() => void LibraryService.RevealPath(savedPath).catch(() => undefined)}>
                Show in folder
              </Button>
            </div>
          )}
          {!isLatest && (
            <Tablet tone="pearl" title={`Version ${spec.version}: read only`}>
              The current version is v{latest.version}.
              <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>
                Go to v{latest.version}
              </Button>
            </Tablet>
          )}
          {dirtyHit.length > 0 && (
            <Tablet tone="sunstone" title="Uncommitted changes in files this spec touches">
              You have uncommitted changes in {dirtyHit.slice(0, 3).join(", ")}
              {dirtyHit.length > 3 ? ` and ${dirtyHit.length - 3} more` : ""}. They stay yours; Foundry works on its own branch.
            </Tablet>
          )}
          {spec.questions.length > 0 && (
            <section className={styles.questions} aria-label="Questions from Opus">
              {spec.questions.map((q, i) => (
                <Tablet key={i} tone="sunstone" title={`Question ${i + 1}`}>
                  <p className={styles.question}>{q}</p>
                  <textarea
                    className={styles.answer}
                    aria-label={`Answer to question ${i + 1}`}
                    placeholder={canReview ? "Your answer" : "No answer"}
                    value={answered(i)}
                    readOnly={!canReview}
                    rows={2}
                    onChange={(e) => update((d) => ({ ...d, answers: { ...d.answers, [i]: e.target.value } }))}
                  />
                </Tablet>
              ))}
            </section>
          )}
          {diff && (
            <p className={styles.diffSummary} role="status">
              {diff.counts.added + diff.counts.removed + diff.counts.changed === 0
                ? `No change in the text since v${prev?.version}.`
                : `Since v${prev?.version}: ${diff.counts.added} added, ${diff.counts.changed} changed, ${diff.counts.removed} removed.`}
            </p>
          )}
          {spec.summary && !editing && <p className={styles.summary}>{spec.summary}</p>}

          {editing ? (
            <div className={styles.editWrap} data-preview={showPreview ? "true" : undefined}>
              <textarea className={styles.specEditor} aria-label="Edit the spec" spellCheck value={editText} onChange={(e) => setEditText(e.target.value)} />
              <div className={styles.previewPane}>
                <Markdown source={editText} files={knownFiles} />
              </div>
              <div className={styles.editBar}>
                <Button size="sm" className={styles.previewToggle} onClick={() => setShowPreview((p) => !p)}>
                  {showPreview ? "Hide preview" : "Show preview"}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                  Discard
                </Button>
                <Button size="sm" variant="primary" loading={busy === "edit"} disabled={editText.trim() === "" || editText === spec.markdown} title={editText === spec.markdown ? "Nothing changed" : undefined} onClick={() => void saveEdit()}>
                  Save as v{latest.version + 1}
                </Button>
              </div>
            </div>
          ) : (
            <div className={styles.read}>
              <Markdown source={spec.markdown} files={knownFiles} diff={diff} pinned={pinned} onPin={canReview ? onPin : undefined} afterBlock={notesAt} />
              <CriteriaList items={spec.acceptance} canPin={canReview} onPin={onPin} pinned={pinned} notesAt={notesAt} />
              <ManualTests items={spec.manualTests} canPin={canReview} onPin={onPin} pinned={pinned} notesAt={notesAt} />
            </div>
          )}

          {(canReview || spec.notes.length > 0) && !editing && (
            <section className={styles.summaryBlock} aria-label="Notes">
              <h3 className={styles.blockTitle}>Notes ({totalNotes})</h3>
              {canReview ? (
                <>
                  {sendNotes
                    .filter((n) => n.anchor !== "")
                    .map((n, i) => (
                      <p key={i} className={styles.summaryNote}>
                        <Chip tone="sunstone">{n.anchor.length > 24 ? "block" : n.anchor}</Chip>
                        {n.quote && <span className={styles.summaryQuote}>{n.quote.slice(0, 80)}</span>}
                        <span>{n.text}</span>
                      </p>
                    ))}
                  <textarea
                    ref={generalRef}
                    className={styles.answer}
                    aria-label="General note"
                    placeholder="A note about the whole spec"
                    value={draft.general}
                    rows={2}
                    onChange={(e) => update((d) => ({ ...d, general: e.target.value }))}
                  />
                </>
              ) : (
                spec.notes.map((n, i) => (
                  <p key={i} className={styles.summaryNote}>
                    <Chip tone="sunstone">{n.anchor === "" ? "whole spec" : n.anchor.length > 24 ? "block" : n.anchor}</Chip>
                    {n.quote && <span className={styles.summaryQuote}>{n.quote.slice(0, 80)}</span>}
                    <span>{n.text}</span>
                  </p>
                ))
              )}
            </section>
          )}
        </div>
      </div>
      {atGate && (
        <div className={styles.decide} role="group" aria-label="Your decision">
          <span className={styles.decideHint}>{approveBlock || "Approve to start building, or pin notes and send it back."}</span>
          <Button size="sm" variant="secondary" icon="undo-2" disabled={sendBlock !== ""} title={sendBlock || "Send the spec back to Opus with your notes"} onClick={() => void sendBack()} loading={busy === "send"}>
            Send back
          </Button>
          <Button size="sm" variant="primary" icon="check" disabled={approveBlock !== ""} title={approveBlock || "Approve this spec and start building"} onClick={() => void approve()} loading={busy === "approve"}>
            Approve
          </Button>
        </div>
      )}
    </div>
  );
}
