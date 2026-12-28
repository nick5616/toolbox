import { useCallback, useMemo, useRef, useState } from "react";
import { Banner, Button, ClickInHost, toast } from "@/components";
import { DownloaderService, DownloadMode, LibraryService, type DownloaderOptions } from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { useToolHandoff } from "@/lib/embed";
import { toAppError } from "@/lib/errors";
import { useShortcut } from "@/lib/shortcuts";
import { useSettings } from "@/state/settings";
import type { ToolViewProps } from "@/tools";
import { DepsBanner, useDepsBlockReason } from "./DepsBanner";
import { OptionsPanel } from "./OptionsPanel";
import { RecentDownloads } from "./RecentDownloads";
import { UrlInput } from "./UrlInput";
import { useModuleOptions } from "../_kit/useModuleOptions";
import { DEFAULT_OPTIONS, MODULE_ID, sanitizeOptions } from "./options";
import { checksumError, suggestsFileMode } from "./fileMode";
import { validateTrim, type TrimErrors } from "./timecode";
import { parseUrls, urlsError, validUrls } from "./urls";
import styles from "./DownloaderView.module.css";

export default function DownloaderView(_props: ToolViewProps) {
  const [text, setText] = useState("");
  const [opts, setOpts, loaded] = useModuleOptions(MODULE_ID, DEFAULT_OPTIONS, sanitizeOptions);
  const options: DownloaderOptions | null = loaded ? opts : null;
  const [serverUrlErrors, setServerUrlErrors] = useState<Record<string, string>>({});
  const [serverTrim, setServerTrim] = useState<TrimErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const libraryDir = useSettings((s) => s.settings.libraryDir);
  const fileMode = options?.mode === DownloadMode.ModeFile;
  const blockReason = useDepsBlockReason(fileMode);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);


  // Handoff from drop/paste.
  useToolHandoff(MODULE_ID, (h) => {
    setText(h.inputs.join("\n"));
    setServerUrlErrors({});
    requestAnimationFrame(() => submitRef.current?.focus());
  });

  const parsed = useMemo(() => parseUrls(text, fileMode), [text, fileMode]);
  const fileLinks = useMemo(() => (fileMode ? 0 : validUrls(parsed).filter(suggestsFileMode).length), [parsed, fileMode]);
  const urls = useMemo(() => validUrls(parsed), [parsed]);
  const listError = useMemo(() => urlsError(parsed), [parsed]);

  const trimErrors: TrimErrors = useMemo(() => {
    const client = options ? validateTrim(options.trimEnabled, options.trimStart, options.trimEnd) : {};
    return { ...serverTrim, ...client };
  }, [options, serverTrim]);

  const patchOptions = useCallback((patch: Partial<DownloaderOptions>) => {

    setServerTrim({});
    setOpts((o) => ({ ...o, ...patch }));
  }, []);

  const onText = useCallback((v: string) => {
    setText(v);
    setServerUrlErrors({});
  }, []);

  const submit = useCallback(
    async (override?: Partial<DownloaderOptions>) => {
      if (!options || submitting || blockReason) return;
      const opts = { ...options, ...override };
      const list = validUrls(parseUrls(text, opts.mode === DownloadMode.ModeFile));
      if (list.length === 0 || list.length > 50) return;
      if (opts.mode !== DownloadMode.ModeFile && Object.keys(validateTrim(opts.trimEnabled, opts.trimStart, opts.trimEnd)).length > 0) return;
      if (opts.mode === DownloadMode.ModeFile && checksumError(opts.checksum)) return;
      setSubmitting(true);
      try {
        await DownloaderService.Enqueue(list, opts);
        setText("");
        setServerUrlErrors({});
        setServerTrim({});
        toast({ title: list.length === 1 ? "1 download queued" : `${list.length} downloads queued`, tone: "success" });
      } catch (e) {
        const err = toAppError(e);
        const fields = err.fields ?? {};
        const urlErrs: Record<string, string> = {};
        const trim: TrimErrors = {};
        let mapped = false;
        for (const [k, msg] of Object.entries(fields)) {
          const m = /^inputs\.(\d+)$/.exec(k);
          const url = m ? list[Number(m[1])] : undefined;
          if (url) {
            urlErrs[url] = msg;
            mapped = true;
          } else if (k === "trimStart" || k === "trimEnd") {
            trim[k] = msg;
            mapped = true;
          }
        }
        if (mapped) {
          setServerUrlErrors(urlErrs);
          setServerTrim(trim);
        }
        toast({ title: err.message, description: err.hint, tone: "danger" });
      } finally {
        setSubmitting(false);
      }
    },
    [options, submitting, blockReason, text],
  );

  const focusInput = useCallback(() => inputRef.current?.focus(), []);

  useShortcut("Mod+Enter", () => void submit(), { allowInInputs: true });
  useShortcut("Mod+L", focusInput, { allowInInputs: true });

  useCommands([
    { id: "downloader.audio", title: "Download as audio", section: "Downloader", icon: "music", run: () => submit({ mode: DownloadMode.ModeAudio }) },
    { id: "downloader.video", title: "Download as video", section: "Downloader", icon: "film", run: () => submit({ mode: DownloadMode.ModeVideo }) },
    { id: "downloader.file", title: "Download a file", section: "Downloader", icon: "download", run: () => submit({ mode: DownloadMode.ModeFile }) },
    { id: "downloader.focus-input", title: "Focus link input", section: "Downloader", icon: "link", shortcut: "Mod+L", run: focusInput },
  ]);

  const destination = libraryDir ? `${libraryDir}${libraryDir.includes("\\") ? "\\" : "/"}Downloads` : "";
  const canSubmit =
    !!options && urls.length > 0 && !listError && !blockReason && (fileMode ? !checksumError(options.checksum) : Object.keys(trimErrors).length === 0);

  return (
    <ClickInHost className={styles.host}>
    <div className={styles.root}>
      <DepsBanner fileMode={fileMode} />

      <UrlInput ref={inputRef} value={text} onChange={onText} parsed={parsed} serverErrors={serverUrlErrors} listError={listError} />

      {fileLinks > 0 && (
        <Banner
          tone="info"
          title={fileLinks === 1 ? "This link looks like a file, not a video" : "These links look like files, not videos"}
          action={
            <Button size="sm" variant="primary" data-tip="Download as a file, exactly as it is" onClick={() => patchOptions({ mode: DownloadMode.ModeFile })}>
              Switch to File
            </Button>
          }
        >
          File mode saves it as it is and shows its SHA-256.
        </Banner>
      )}

      {options && <OptionsPanel options={options} onChange={patchOptions} trimErrors={trimErrors} />}

      <div className={styles.submit}>
        <Button
          ref={submitRef}
          variant="primary"
          icon="download"
          kbd="Mod+Enter"
          loading={submitting}
          disabled={!canSubmit}
          data-tip={
            canSubmit
              ? "Start downloading every valid link below with these options"
              : blockReason ?? (urls.length === 0 ? "Paste at least one valid link first" : listError || "Fix the highlighted problems first")
          }
          onClick={() => void submit()}
        >
          {urls.length > 0 ? `Download ${urls.length}` : "Download"}
        </Button>
        {destination && (
          <Button
            variant="ghost"
            icon="folder-open"
            data-tip={`Open the folder where finished downloads are saved (${destination})`}
            onClick={() => void LibraryService.OpenLibraryFolder("Downloads").catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }))}
          >
            Downloads folder
          </Button>
        )}
        {blockReason && (
          <p className={styles.reason} data-tip="Why downloading is unavailable">
            {blockReason}
          </p>
        )}
      </div>

      <RecentDownloads />
    </div>
    </ClickInHost>
  );
}
