import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent } from "react";
import { Button, SegmentedControl, TextArea, TextField, toast } from "@/components";
import { FilesService, InboxCaptureKind, InboxLinkAction, InboxService, type InboxCaptureResult } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { isWebLink } from "./model";
import { system } from "./system";
import styles from "./CaptureBox.module.css";

export interface CaptureBoxHandle {
  focus(): void;
  /** Clears the box (the popup does this each time it is shown). */
  reset(): void;
}

export interface CaptureBoxProps {
  /** Where the capture came from: stored with the item. */
  source: "popup" | "window";
  /** Called after something was saved. */
  onSaved?: (res: InboxCaptureResult) => void;
  /** Escape pressed in the box. */
  onEscape?: () => void;
  /** Also offer "Add files…" (a native dialog: not in the popup, which closes when it loses focus). */
  files?: boolean;
  autoFocus?: boolean;
}

const LINK_ACTIONS = [
  { value: InboxLinkAction.LinkSave, label: "Save link", tip: "Keep the link in the Inbox" },
  { value: InboxLinkAction.LinkArchive, label: "Archive page", tip: "Keep the link and save a copy of the page with Web Archiver" },
  { value: InboxLinkAction.LinkDownload, label: "Download", tip: "Keep the link and download it with the Downloader" },
] as const;

/**
 * The one-line capture box (Phase 28 Part B §B2.1): Enter saves a thought, a
 * pasted link offers Save link / Archive page / Download, the Clipboard chip
 * saves what is on the clipboard (only when pressed), and the "For" chip tags
 * a project. It never types into other apps and never touches the microphone.
 */
export const CaptureBox = forwardRef<CaptureBoxHandle, CaptureBoxProps>(function CaptureBox({ source, onSaved, onEscape, files = false, autoFocus = true }, ref) {
  const [text, setText] = useState("");
  const [project, setProject] = useState("");
  const [forOpen, setForOpen] = useState(false);
  const [action, setAction] = useState<InboxLinkAction>(InboxLinkAction.LinkSave);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const flash = useRef<ReturnType<typeof setTimeout> | null>(null);

  const link = isWebLink(text);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => area.current?.focus(),
      reset: () => {
        setText("");
        setProblem("");
        setSaved(false);
        setAction(InboxLinkAction.LinkSave);
        setForOpen(false);
        setProject("");
      },
    }),
    [],
  );

  useEffect(() => {
    if (autoFocus) area.current?.focus();
  }, [autoFocus]);
  useEffect(
    () => () => {
      if (flash.current) clearTimeout(flash.current);
    },
    [],
  );

  const done = useCallback(
    (res: InboxCaptureResult) => {
      setSaved(true);
      setProblem(res.warning);
      if (res.warning) toast({ title: res.warning, tone: "warn" });
      if (flash.current) clearTimeout(flash.current);
      flash.current = setTimeout(() => setSaved(false), 900);
      onSaved?.(res);
    },
    [onSaved],
  );

  const send = useCallback(
    async (req: Parameters<typeof InboxService.Capture>[0]) => {
      setBusy(true);
      setProblem("");
      try {
        const res = await InboxService.Capture(req);
        done(res);
        return true;
      } catch (e) {
        setProblem(toAppError(e).message);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [done],
  );

  const save = useCallback(async () => {
    const t = text.trim();
    if (!t || busy) return;
    const ok = await send({
      kind: link ? InboxCaptureKind.CaptureLink : InboxCaptureKind.CaptureText,
      text: link ? "" : t,
      url: link ? t : "",
      action: link ? action : InboxLinkAction.$zero,
      files: [],
      project: project.trim(),
      source,
    });
    if (ok) {
      setText("");
      setAction(InboxLinkAction.LinkSave);
    }
  }, [text, busy, send, link, action, project, source]);

  const fromClipboard = useCallback(async () => {
    if (busy) return;
    const clip = await system.clipboard();
    if (clip.files.length > 0) {
      await send({ kind: InboxCaptureKind.CaptureFiles, text: "", url: "", action: InboxLinkAction.$zero, files: clip.files, project: project.trim(), source });
      return;
    }
    if (clip.text.trim() === "") {
      setProblem("The clipboard is empty.");
      return;
    }
    await send({ kind: InboxCaptureKind.CaptureClip, text: clip.text, url: "", action: InboxLinkAction.$zero, files: [], project: project.trim(), source });
  }, [busy, send, project, source]);

  const addFiles = useCallback(async () => {
    try {
      const picked = await FilesService.PickWith("Add to the Inbox", null, true);
      if (picked && picked.length > 0) {
        await send({ kind: InboxCaptureKind.CaptureFiles, text: "", url: "", action: InboxLinkAction.$zero, files: picked, project: project.trim(), source });
      }
    } catch (e) {
      setProblem(toAppError(e).message);
    }
  }, [send, project, source]);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onEscape?.();
    }
  };

  return (
    <div className={styles.root} onKeyDown={onKeyDown}>
      <TextArea
        ref={area}
        className={styles.input}
        minRows={1}
        maxRows={6}
        value={text}
        aria-label="Capture to Inbox"
        placeholder="Jot a thought, paste a link… Enter saves"
        data-tip="Enter saves it to the Inbox, Shift+Enter starts a new line"
        onChange={(e) => {
          setText(e.target.value);
          setProblem("");
        }}
      />
      <div className={styles.chips}>
        {link ? (
          <SegmentedControl aria-label="What to do with this link" size="sm" value={action} options={LINK_ACTIONS} onChange={setAction} />
        ) : null}
        {forOpen || project ? (
          <span className={styles.forChip}>
            <span className={styles.forLabel}>For</span>
            <TextField
              className={styles.forInput}
              aria-label="For project"
              placeholder="project"
              value={project}
              autoFocus={forOpen && !project}
              onChange={(e) => setProject(e.target.value)}
            />
          </span>
        ) : (
          <Button size="sm" variant="ghost" icon="folder" data-tip="Say which project this is for" onClick={() => setForOpen(true)}>
            For…
          </Button>
        )}
        <Button size="sm" variant="ghost" icon="clipboard" disabled={busy} data-tip="Put what is on the clipboard in the Inbox. Nothing is read until you press this" onClick={() => void fromClipboard()}>
          Clipboard
        </Button>
        {files ? (
          <Button size="sm" variant="ghost" icon="plus" disabled={busy} data-tip="Copy files into the Inbox folder; the originals aren't touched" onClick={() => void addFiles()}>
            Files…
          </Button>
        ) : null}
        <span className={styles.spacer} />
        {saved ? (
          <span className={`${styles.saved} forge-flare`} role="status">
            Saved
          </span>
        ) : null}
        <Button size="sm" variant="primary" kbd="Enter" loading={busy} disabled={text.trim() === ""} data-tip="Save to the Inbox" onClick={() => void save()}>
          Save
        </Button>
      </div>
      {problem ? (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
});
