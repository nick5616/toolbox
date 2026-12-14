import { useEffect, useState } from "react";
import { Button, Icon, IconButton, Spinner, toast } from "@/components";
import { MediaPlayer, useMediaSource } from "@/components/media";
import { LibraryService, NotesService, type NoteEmbed } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import { revealLabel } from "@/lib/platform";
import { useThumbState } from "@/lib/thumbs";
import styles from "./EmbedCard.module.css";

// What an embedded library file looks like inside a note (SPEC §B2.2): a
// thumbnail, a player or a file card, always with the file contract —
// Show in folder, Open and Save a copy. Only files inside the library resolve;
// an external web picture is never loaded (Toolbox makes no network calls for notes).

const CACHE_MS = 15_000;
const cache = new Map<string, { at: number; p: Promise<NoteEmbed> }>();

/** ResolveEmbed with a short cache, so redrawing a note doesn't ask again for every card. */
export function resolveEmbed(target: string): Promise<NoteEmbed> {
  const hit = cache.get(target);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.p;
  const p = NotesService.ResolveEmbed(target);
  cache.set(target, { at: Date.now(), p });
  p.catch(() => cache.delete(target));
  return p;
}

/** Forget cached resolutions (tests; the library changed). */
export function clearEmbedCache(): void {
  cache.clear();
}

async function run(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
  }
}

function Actions({ info, target }: { info: NoteEmbed; target: string }) {
  return (
    <span className={styles.actions}>
      <IconButton size="sm" icon="folder-open" label={revealLabel} data-tip="Show this file in its folder" onClick={() => void run(LibraryService.RevealPath(info.path))} />
      <IconButton size="sm" icon="external-link" label="Open" data-tip="Open this file in its default app" onClick={() => void run(NotesService.OpenEmbed(target))} />
      <IconButton
        size="sm"
        icon="download"
        label="Save a copy…"
        data-tip="Save a copy somewhere else; the one in your library stays"
        onClick={() =>
          void run(
            LibraryService.SaveCopy("", info.path).then((dst) => {
              if (dst) toast({ title: `Saved a copy to ${displayPath(dst)}`, tone: "success" });
            }),
          )
        }
      />
    </span>
  );
}

function Picture({ info, target }: { info: NoteEmbed; target: string }) {
  const t = useThumbState(info.path, 640);
  if (t.status === "loading") return <div className={styles.wait}><Spinner size={14} label="Loading picture" /></div>;
  if (t.status === "error") return <div className={styles.wait}>Can&apos;t show this picture</div>;
  return (
    <button type="button" className={styles.pic} data-tip="Open this picture in its default app" onClick={() => void run(NotesService.OpenEmbed(target))}>
      <img src={t.src} alt={info.name} />
    </button>
  );
}

function Player({ info }: { info: NoteEmbed }) {
  const state = useMediaSource(info.path);
  if (state.status === "loading" || state.status === "preparing") {
    return <div className={styles.wait}><Spinner size={14} label="Getting it ready" />{state.status === "preparing" ? " Making a preview copy…" : null}</div>;
  }
  if (state.status !== "ready" || !state.source) return <div className={styles.wait}>Can&apos;t play this file here</div>;
  return <MediaPlayer source={state.source} kind={info.kind === "video" ? "video" : "audio"} path={info.path} compact={info.kind === "audio"} keyboard={false} className={styles.player} />;
}

export interface EmbedCardProps {
  target: string;
  alias: string;
  external: boolean;
  onOpenNote: (path: string) => void;
}

export function EmbedCard({ target, alias, external, onOpenNote }: EmbedCardProps) {
  const [info, setInfo] = useState<NoteEmbed | null>(null);
  const [failed, setFailed] = useState(false);
  const [play, setPlay] = useState(false);
  useEffect(() => {
    if (external) return;
    let off = false;
    setInfo(null);
    resolveEmbed(target).then(
      (e) => !off && setInfo(e),
      () => !off && setFailed(true),
    );
    return () => {
      off = true;
    };
  }, [target, external]);

  if (external) {
    return (
      <div className={`${styles.card} ${styles.dim}`}>
        <Icon name="image" size={16} />
        <span className={styles.name} data-tip={target}>A picture from the web isn&apos;t loaded</span>
        <span className={styles.meta}>Toolbox makes no network calls for notes</span>
      </div>
    );
  }
  if (failed) return <div className={`${styles.card} ${styles.dim}`}><Icon name="triangle-alert" size={16} />Couldn&apos;t look up {target}</div>;
  if (!info) return <div className={styles.card}><Spinner size={14} label="Looking up" /></div>;
  if (!info.found) {
    return (
      <div className={`${styles.card} ${styles.dim}`}>
        <Icon name="triangle-alert" size={16} />
        <span className={styles.name} data-tip={target}>Can&apos;t find {target}</span>
        <span className={styles.meta}>Embeds take files from your library</span>
      </div>
    );
  }
  if (info.kind === "note") {
    return (
      <button type="button" className={`${styles.card} ${styles.noteCard}`} data-tip={`Open ${info.notePath}`} onClick={() => onOpenNote(info.notePath)}>
        <Icon name="file-text" size={16} />
        <span className={styles.name}>{info.name || info.notePath}</span>
        <span className={styles.meta}>{info.notePath}</span>
      </button>
    );
  }
  return (
    <figure className={styles.figure}>
      <figcaption className={styles.head}>
        <span className={styles.name} data-tip={displayPath(info.path)}>{alias && !/^\d+(x\d+)?$/.test(alias) ? alias : info.name}</span>
        <span className={styles.meta} data-tip={displayPath(info.path)}>Library · {info.rel}</span>
        <Actions info={info} target={target} />
      </figcaption>
      {info.kind === "image" && <Picture info={info} target={target} />}
      {(info.kind === "audio" || info.kind === "video") &&
        (play ? (
          <Player info={info} />
        ) : (
          <div className={styles.wait}>
            <Button size="sm" variant="secondary" icon="play" data-tip="Load the player; nothing plays until you press play" onClick={() => setPlay(true)}>
              {info.kind === "video" ? "Show video" : "Show player"}
            </Button>
          </div>
        ))}
      {(info.kind === "pdf" || info.kind === "file") && (
        <div className={styles.wait}>
          <Icon name={info.kind === "pdf" ? "file-text" : "file"} size={16} />
          {info.kind === "pdf" ? "PDF" : "File"}
        </div>
      )}
    </figure>
  );
}
