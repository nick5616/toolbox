import { Browser } from "@wailsio/runtime";
import { useEffect, useRef, useState } from "react";
import { Button, IconButton, MenuButton, SegmentedControl, TextArea } from "@/components";
import { MediaPlayer, useMediaSource, type MediaPlayerHandle } from "@/components/media";
import { ArchiverService, DownloaderService, LaterService, LibraryService, type LaterItem } from "@/lib/api";
import { announceWhenDone, useJob } from "@/state/jobs";
import { ResultRow } from "@/tools/_kit";
import { baseName, KIND_LABEL, positionText, snoozePresets, snoozeText } from "./logic";
import { attempt, type LaterList } from "./useLater";
import styles from "./Later.module.css";

const STATES = [
  { value: "todo", label: "To do" },
  { value: "doing", label: "Doing" },
  { value: "done", label: "Done" },
] as const;

/** The Library output behind a file (so Open works); "" when it isn't one. */
function useOutputId(path: string): string {
  const [id, setId] = useState("");
  useEffect(() => {
    setId("");
    if (!path) return;
    let live = true;
    LibraryService.Detail(path).then(
      (d) => {
        if (live) setId(d.output?.id ?? "");
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [path]);
  return id;
}

const SAVE_EVERY_MS = 5000;

/** A local video or audio file with a remembered place. */
function Resume({ item, onSaved }: { item: LaterItem; onSaved: (it: LaterItem) => void }) {
  const kind = /\.(mp3|wav|flac|m4a|ogg|opus|aac)$/i.test(item.path) ? "audio" : "video";
  const media = useMediaSource(item.path);
  const player = useRef<MediaPlayerHandle>(null);
  const sought = useRef("");
  const lastSave = useRef(0);
  const source = media.status === "ready" ? media.source : undefined;

  const save = (ms: number) => {
    lastSave.current = Date.now();
    void LaterService.SetPosition(item.id, Math.round(ms)).then(onSaved, () => undefined);
  };
  // Closing the item (or switching) keeps the place.
  const latest = useRef(0);
  useEffect(() => {
    const id = item.id;
    return () => {
      if (latest.current > 0) void LaterService.SetPosition(id, Math.round(latest.current)).then(onSaved, () => undefined);
    };
  }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!source) return <p className={styles.muted}>{media.status === "error" ? (media.error?.message ?? "This can't be played here.") : "Getting it ready to play…"}</p>;
  return (
    <div className={styles.player}>
      <MediaPlayer
        ref={player}
        source={source}
        kind={kind}
        path={item.path}
        onDuration={() => {
          if (sought.current !== item.id && item.positionMs > 0) {
            sought.current = item.id;
            player.current?.seek(item.positionMs);
          }
        }}
        onTime={(ms) => {
          latest.current = ms;
          if (ms > 0 && Date.now() - lastSave.current > SAVE_EVERY_MS) save(ms);
        }}
        onPlayingChange={(playing) => {
          if (!playing && latest.current > 0) save(latest.current);
        }}
      />
    </div>
  );
}

export interface DetailProps {
  item: LaterItem;
  list: LaterList;
}

/** One item: its note, state, snooze, the saved copy and (for local media) where you were. */
export function Detail({ item, list }: DetailProps) {
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note);
  const [followId, setFollowId] = useState("");
  const [custom, setCustom] = useState("");
  const job = useJob(followId);
  const outputId = useOutputId(item.path);
  const isMedia = item.kind === "video" && item.path !== "" && /\.(mp4|mov|mkv|webm|avi|m4v|mp3|wav|flac|m4a|ogg|opus|aac)$/i.test(item.path);
  const now = Date.now();
  const snoozed = item.state !== "done" && item.snoozeUntil > now;

  useEffect(() => {
    setTitle(item.title);
    setNote(item.note);
  }, [item.id, item.title, item.note]);

  // When an archive or download finishes the item gains its saved copy.
  const status = job?.status;
  useEffect(() => {
    if (status === "done") void list.reload();
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = async (p: PromiseLike<LaterItem[] | null>) => {
    const next = await attempt(p);
    if (next) list.patch(next);
  };
  const follow = async (jobs: ReadonlyArray<{ id: string }> | null | undefined) => {
    const j = jobs?.[0];
    if (!j) return;
    announceWhenDone(j.id);
    setFollowId(j.id);
    await attempt(LaterService.Follow(item.id, j.id));
  };
  const archive = async () => {
    const defaults = await attempt(ArchiverService.Defaults());
    if (defaults) await follow(await attempt(ArchiverService.Enqueue([item.url], defaults)));
  };
  const download = async () => {
    const defaults = await attempt(DownloaderService.Defaults());
    if (defaults) await follow(await attempt(DownloaderService.Enqueue([item.url], defaults)));
  };
  const customUntil = custom ? new Date(custom).getTime() : 0;

  return (
    <aside className={styles.detail} aria-label="Item details">
      <input
        className={styles.detailTitle}
        aria-label="Title"
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => {
          if (title.trim() && title !== item.title) void attempt(LaterService.SetTitle(item.id, title)).then((it) => it && list.patch([it]));
          else setTitle(item.title);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      <p className={styles.muted}>
        {KIND_LABEL[item.kind] ?? "Item"}
        {item.positionMs > 0 ? ` · you were at ${positionText(item.positionMs)}` : ""}
      </p>
      <SegmentedControl aria-label="State" size="sm" value={item.state as "todo" | "doing" | "done"} options={STATES} onChange={(s) => void change(LaterService.SetState([item.id], s))} />

      {item.url && (
        <div className={styles.actions}>
          <Button size="sm" variant="secondary" icon="external-link" onClick={() => void Browser.OpenURL(item.url).catch(() => undefined)}>
            Open link
          </Button>
          <Button size="sm" variant="secondary" icon="archive" data-tip="Save a copy of the page in your Library (Web Archiver)" onClick={() => void archive()}>
            Archive page
          </Button>
          <Button size="sm" variant="secondary" icon="download" data-tip="Download the video or audio (Downloader)" onClick={() => void download()}>
            Download
          </Button>
        </div>
      )}
      {job && job.status !== "done" && job.status !== "failed" && job.status !== "cancelled" && <p className={styles.muted}>Saving… {job.message}</p>}
      {job?.status === "failed" && <p className={styles.muted}>That didn't work: {job.error}</p>}

      {item.path && (
        <ResultRow path={item.path} outputId={outputId || undefined} name={baseName(item.path)} icon={item.kind === "pdf" ? "file-text" : "file"} moduleId="later" meta={item.url ? "Saved copy" : undefined} />
      )}
      {isMedia && <Resume item={item} onSaved={(it) => list.patch([it])} />}

      <TextArea
        aria-label="Note"
        placeholder="Why is this here? What are you hoping to get from it?"
        minRows={3}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => {
          if (note !== item.note) void attempt(LaterService.SetNote(item.id, note)).then((it) => it && list.patch([it]));
        }}
      />

      <div className={styles.actions}>
        <MenuButton
          size="sm"
          variant="secondary"
          icon="moon"
          label="Snooze until…"
          items={() => snoozePresets(new Date()).map((p) => ({ id: p.id, label: `${p.label} (${snoozeText(p.until)})`, onSelect: () => void change(LaterService.Snooze([item.id], p.until)) }))}
        />
        <IconButton size="sm" icon="trash-2" label="Remove from Later" onClick={() => void attempt(LaterService.Remove([item.id])).then(() => list.drop([item.id]))} />
      </div>
      <div className={styles.snoozeCustom}>
        <input type="datetime-local" className={styles.dateInput} aria-label="Snooze until a date and time" value={custom} onChange={(e) => setCustom(e.target.value)} />
        <Button size="sm" disabled={!customUntil || customUntil <= now} onClick={() => void change(LaterService.Snooze([item.id], customUntil)).then(() => setCustom(""))}>
          Snooze
        </Button>
      </div>
      {snoozed && (
        <div className={styles.snoozeNote}>
          <span>Hidden until {snoozeText(item.snoozeUntil)}</span>
          <Button size="sm" variant="ghost" onClick={() => void change(LaterService.Snooze([item.id], 0))}>
            Bring back now
          </Button>
        </div>
      )}
    </aside>
  );
}
