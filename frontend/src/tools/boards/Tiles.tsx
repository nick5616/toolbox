import { memo, useEffect, useRef, useState } from "react";
import { Browser } from "@wailsio/runtime";
import { Button, Icon, IconButton, toast } from "@/components";
import { MediaPlayer, useMediaSource, type MediaPlayerHandle } from "@/components/media";
import { BoardsService, MediaService, type BoardNotePreview } from "@/lib/api";
import { displayText } from "@/lib/displayPath";
import { LRU, Limiter, useThumbState } from "@/lib/thumbs";
import { baseName, GROUP_STRIP, hostOf, isWebUrl, type Tile } from "./model";
import styles from "./boards.module.css";

/** Thumbnail size for a tile at this zoom: 320, 640 or 1280 pixels on the long side. */
export function thumbTier(longSidePx: number): number {
  return longSidePx <= 300 ? 320 : longSidePx <= 600 ? 640 : 1280;
}

const dpr = (): number => (typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1);

function Picture({ path, w, h, zoom }: { path: string; w: number; h: number; zoom: number }) {
  const t = useThumbState(path, thumbTier(Math.max(w, h) * zoom * dpr()));
  if (t.status === "ok") return <img className={styles.pic} src={t.src} alt="" draggable={false} />;
  return (
    <div className={styles.picEmpty} data-state={t.status}>
      <Icon name="image" size={20} />
      {t.status === "error" ? <span>{baseName(path)}</span> : null}
    </div>
  );
}

// Video stills: a small cache and two at a time, like thumbnails.
const stillCache = new LRU<string>(120);
const stillLimiter = new Limiter(2);

function useStill(path: string, ms: number, enabled: boolean): string {
  const key = `${path}#${ms}`;
  const [src, setSrc] = useState(() => stillCache.get(key) ?? "");
  useEffect(() => {
    const hit = stillCache.get(key);
    if (hit) {
      setSrc(hit);
      return;
    }
    setSrc("");
    if (!enabled) return;
    let off = false;
    stillLimiter
      .push(() => MediaService.Frame(path, ms, 640), () => off)
      .then((url) => {
        if (url && !off) {
          stillCache.set(key, url);
          setSrc(url);
        }
      })
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [key, path, ms, enabled]);
  return src;
}

function VideoTile({ t, onPatch, editing }: { t: Tile; onPatch: (p: Partial<Tile>) => void; editing: boolean }) {
  const still = useStill(t.path, t.stillMs, !editing);
  const media = useMediaSource(editing ? t.path : null);
  const player = useRef<MediaPlayerHandle>(null);
  if (editing) {
    return (
      <div className={styles.videoEdit} data-nodrag="">
        {media.status === "ready" && media.source ? (
          <MediaPlayer ref={player} className={styles.videoPlayer} source={media.source} kind="video" path={t.path} />
        ) : (
          <div className={styles.picEmpty}>{media.status === "error" ? "This video can't be previewed" : "Preparing…"}</div>
        )}
        <Button
          size="sm"
          variant="primary"
          data-tip="Use the frame on screen as this tile's still"
          onClick={() => onPatch({ stillMs: Math.max(0, Math.round(player.current?.currentMs() ?? 0)) })}
        >
          Use this frame
        </Button>
      </div>
    );
  }
  return (
    <>
      {still ? <img className={styles.pic} src={still} alt="" draggable={false} /> : <div className={styles.picEmpty}><Icon name="film" size={22} /></div>}
      <span className={styles.playBadge} aria-hidden="true">
        <Icon name="play" size={16} />
      </span>
    </>
  );
}

function SwatchTile({ t }: { t: Tile }) {
  const copy = (c: string) => {
    void navigator.clipboard
      ?.writeText(c)
      .then(() => toast({ title: `Copied ${c}`, tone: "success" }))
      .catch(() => undefined);
  };
  return (
    <div className={styles.swatch}>
      {t.colors.map((c, i) => (
        <button key={`${c}${i}`} type="button" className={styles.strip} style={{ background: c }} data-nodrag="" data-tip={`${c}: click to copy`} aria-label={`Copy ${c}`} onClick={() => copy(c)}>
          <span className={styles.stripHex}>{c.toUpperCase()}</span>
        </button>
      ))}
    </div>
  );
}

function TextTile({ t, editing, onText, onDone }: { t: Tile; editing: boolean; onText: (s: string) => void; onDone: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (editing) {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [editing]);
  if (editing) {
    return (
      <textarea
        ref={ref}
        className={styles.textEdit}
        data-nodrag=""
        aria-label="Text card"
        value={t.text}
        maxLength={5000}
        onChange={(e) => onText(e.target.value)}
        onBlur={onDone}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onDone();
        }}
      />
    );
  }
  return <div className={styles.textBody}>{t.text || <span className={styles.faint}>Double-click to type</span>}</div>;
}

function LinkTile({ t }: { t: Tile }) {
  return (
    <div className={styles.cardBody}>
      <span className={styles.cardKicker}>
        <Icon name="link" size={12} /> {hostOf(t.url)}
      </span>
      <span className={styles.cardTitle}>{t.title || t.url}</span>
      {t.title ? <span className={styles.cardSub}>{t.url}</span> : null}
      {t.preview ? (
        <span className={styles.archived} data-tip="An archived copy of this page is saved in your library">
          <Icon name="archive" size={12} /> Archived
        </span>
      ) : null}
    </div>
  );
}

function AudioTile({ t, editing, onToggle }: { t: Tile; editing: boolean; onToggle: () => void }) {
  const media = useMediaSource(editing ? t.path : null);
  return (
    <div className={styles.audio}>
      <div className={styles.audioHead}>
        <IconButton size="sm" icon={editing ? "x" : "play"} label={editing ? "Close player" : "Play"} data-nodrag="" data-tip={editing ? "Close the player" : "Play this sound here"} onClick={onToggle} />
        <span className={styles.cardTitle}>{baseName(t.path)}</span>
      </div>
      {editing && media.status === "ready" && media.source ? (
        <div data-nodrag="" className={styles.audioPlayer}>
          <MediaPlayer source={media.source} kind="audio" compact path={t.path} />
        </div>
      ) : null}
    </div>
  );
}

const noteCache = new Map<string, Promise<BoardNotePreview | null>>();
function noteFor(path: string, stamp: number): Promise<BoardNotePreview | null> {
  const key = `${stamp}|${path}`;
  let p = noteCache.get(key);
  if (!p) {
    p = BoardsService.NotePreview(path).catch(() => null);
    noteCache.set(key, p);
  }
  return p;
}

/** Forget cached note previews (a note changed). */
export function clearNoteCache(): void {
  noteCache.clear();
}

function NoteTile({ t, stamp }: { t: Tile; stamp: number }) {
  const [note, setNote] = useState<BoardNotePreview | null | undefined>(undefined);
  useEffect(() => {
    let off = false;
    void noteFor(t.path, stamp).then((n) => !off && setNote(n));
    return () => {
      off = true;
    };
  }, [t.path, stamp]);
  const title = note?.title || baseName(t.path).replace(/\.[^.]+$/, "");
  return (
    <div className={styles.cardBody}>
      <span className={styles.cardKicker}>
        <Icon name="file-text" size={12} /> Note
      </span>
      <span className={styles.cardTitle}>{displayText(title)}</span>
      {note === null ? <span className={styles.cardSub}>This note isn't in your Notes folder</span> : null}
      {note && !note.exists ? <span className={styles.cardSub}>The note file is missing</span> : null}
      {note?.excerpt ? <span className={styles.excerpt}>{displayText(note.excerpt)}</span> : null}
    </div>
  );
}

export interface TileViewProps {
  tile: Tile;
  zoom: number;
  selected: boolean;
  /** A text card or a group's title is being typed; a video or audio player is open. */
  editing: boolean;
  noteStamp: number;
  onPatch: (id: string, patch: Partial<Tile>, key?: string) => void;
  onEditDone: () => void;
  onToggleEdit: (id: string) => void;
  /** Counter-scaled size of the resize handle in canvas units. */
  handle: number;
  /** Connection mode: tiles light up as targets. */
  linking: boolean;
  linkFrom: boolean;
}

/** One tile at its place on the canvas. */
export const TileView = memo(function TileView(p: TileViewProps) {
  const { tile: t, selected, editing } = p;
  const style = { left: t.x, top: t.y, width: t.w, height: t.h } as const;
  if (t.kind === "group") {
    return (
      <div
        className={styles.group}
        style={{ ...style, background: t.fill || undefined }}
        data-tile={t.id}
        data-kind="group"
        data-selected={selected || undefined}
        data-link={p.linking || undefined}
      >
        <div className={styles.groupStrip} style={{ height: GROUP_STRIP }}>
          {editing ? (
            <input
              className={styles.groupInput}
              data-nodrag=""
              aria-label="Group title"
              autoFocus
              value={t.title}
              maxLength={200}
              onChange={(e) => p.onPatch(t.id, { title: e.target.value }, `title:${t.id}`)}
              onBlur={p.onEditDone}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter" || e.key === "Escape") p.onEditDone();
              }}
            />
          ) : (
            <span className={styles.groupTitle}>{t.title || <span className={styles.faint}>Untitled group</span>}</span>
          )}
        </div>
        {selected ? <span className={styles.handle} data-handle="se" style={{ width: p.handle, height: p.handle, right: -p.handle / 2, bottom: -p.handle / 2 }} /> : null}
      </div>
    );
  }
  let body;
  switch (t.kind) {
    case "image":
      body = <Picture path={t.path} w={t.w} h={t.h} zoom={p.zoom} />;
      break;
    case "video":
      body = <VideoTile t={t} editing={editing} onPatch={(patch) => p.onPatch(t.id, patch)} />;
      break;
    case "swatch":
      body = <SwatchTile t={t} />;
      break;
    case "text":
      body = <TextTile t={t} editing={editing} onText={(text) => p.onPatch(t.id, { text }, `text:${t.id}`)} onDone={p.onEditDone} />;
      break;
    case "link":
      body = <LinkTile t={t} />;
      break;
    case "audio":
      body = <AudioTile t={t} editing={editing} onToggle={() => p.onToggleEdit(t.id)} />;
      break;
    case "note":
      body = <NoteTile t={t} stamp={p.noteStamp} />;
      break;
    default:
      body = null;
  }
  return (
    <div
      className={styles.tile}
      style={{ ...style, background: t.kind === "text" && t.fill ? t.fill : undefined }}
      data-tile={t.id}
      data-kind={t.kind}
      data-selected={selected || undefined}
      data-link={p.linkFrom ? "from" : p.linking ? "target" : undefined}
    >
      {body}
      {selected ? <span className={styles.handle} data-handle="se" style={{ width: p.handle, height: p.handle, right: -p.handle / 2, bottom: -p.handle / 2 }} /> : null}
    </div>
  );
});

/** Opens a link in the default browser (only http and https). */
export function openLink(url: string): void {
  if (isWebUrl(url)) void Browser.OpenURL(url).catch(() => undefined);
}
