import { Banner, Button, toast } from "@/components";
import { DepsService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useFfmpegJob } from "@/tools/_kit/DepsGate";
import { isActive, useJobs } from "@/state/jobs";
import { isOk, useDeps } from "@/state/deps";
import styles from "./DepsBanner.module.css";

export const REQUIRED_DEPS = ["yt-dlp", "ffmpeg", "ffprobe"] as const;

/** Reason submit is blocked, or null. Treats a not-yet-loaded deps list as fine. */
export function useDepsBlockReason(fileMode = false): string | null {
  const byId = useDeps((s) => s.byId);
  const loaded = useDeps((s) => s.list.length > 0);
  if (!loaded || fileMode) return null; // file mode never runs yt-dlp or ffmpeg
  if (!isOk(byId["yt-dlp"])) return "yt-dlp isn't installed";
  if (!isOk(byId["ffmpeg"]) || !isOk(byId["ffprobe"])) return "ffmpeg is required for conversion and merging";
  return null;
}

function Hint({ text }: { text: string }) {
  return text ? (
    <code className={styles.hint} data-tip="Run this command in a terminal to install it">
      {text}
    </code>
  ) : null;
}

export function DepsBanner({ fileMode = false }: { fileMode?: boolean }) {
  const byId = useDeps((s) => s.byId);
  const loaded = useDeps((s) => s.list.length > 0);
  const updateYtDlp = useDeps((s) => s.updateYtDlp);
  const installing = useJobs((s) => Object.values(s.byId).some((j) => j.moduleId === "system-ytdlp-update" && isActive(j)));
  const ffJob = useFfmpegJob();
  if (!loaded || fileMode) return null;

  const installFfmpeg = () => {
    DepsService.InstallFFmpeg()
      .then((j) => useJobs.getState().upsert(j))
      .catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));
  };

  const ytdlp = byId["yt-dlp"];
  const ffmpeg = byId["ffmpeg"];
  const ffprobe = byId["ffprobe"];
  const ffBad = !isOk(ffmpeg) || !isOk(ffprobe);
  const noJs = !isOk(byId["deno"]) && !isOk(byId["node"]);

  return (
    <div className={styles.root}>
      {!isOk(ytdlp) && (
        <Banner
          tone="danger"
          title="yt-dlp isn't installed"
          action={
            <Button
              variant="primary"
              size="sm"
              loading={installing}
              data-tip="Download yt-dlp, the program that fetches audio and video from links, and keep it up to date"
              onClick={() => void updateYtDlp().catch(() => undefined)}
            >
              Install yt-dlp
            </Button>
          }
        >
          Toolbox can download and manage it for you.
        </Banner>
      )}
      {ffBad && (
        <Banner
          tone="warn"
          title="ffmpeg is required for conversion and merging"
          action={
            <Button variant="primary" size="sm" icon="download" loading={!!ffJob} data-tip="Download FFmpeg, the program that converts and merges audio and video; it runs only on this computer" onClick={installFfmpeg}>
              Install FFmpeg
            </Button>
          }
        >
          {ffJob?.message || "Toolbox can download and manage it for you."}
        </Banner>
      )}
      {noJs && (
        <Banner tone="info" title="YouTube works best with Deno installed">
          <Hint text={byId["deno"]?.installHint ?? ""} />
        </Banner>
      )}
    </div>
  );
}
