/**
 * The loose sounds of one song, by kind: click to hear, drag out, double-click
 * to rename, right-click for the rest. `LoosePicker` is the same shelf as a
 * button, for tools that load one.
 */
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components";
import { TrackName } from "@/blocks/track-name";
import { ShowInFolder, showInFolder } from "@/blocks/show-in-folder";
import { startPathsDrag } from "@/lib/fileDrag";
import { revealLabel } from "@/lib/platform";
import { playLoose } from "./player";
import { KINDS, grabLoose, setGrabbing, throwOut, useLoose, useLooseShelf, type LooseSet, type LooseSound } from "./store";
import s from "./LooseSounds.module.css";

/** Its name on a pill: the note or word, else its number. */
export function shortName(x: LooseSound): string {
  const file = x.path.replace(/^.*[\\/]/, "").replace(/\.wav$/i, "");
  const n = /(\d+)$/.exec(file)?.[1] ?? "";
  if (!x.note) return n;
  return n === "1" ? x.note : `${x.note} ${n}`;
}

interface PillProps {
  sound: LooseSound;
  play(path: string): void;
  /** Loads it into the tool (the picker); then a pill has a + beside it. */
  onUse?(path: string): void;
}

function Pill({ sound, play, onUse }: PillProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [naming, setNaming] = useState(false);
  const own = shortName(sound);
  const what = `${KINDS.find((k) => k.id === sound.kind)?.label ?? sound.kind} ${own}`;
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("blur", close);
    };
  }, [menu]);
  const item = (label: string, run: () => void) => (
    <button
      type="button"
      role="menuitem"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => {
        setMenu(null);
        run();
      }}
    >
      {label}
    </button>
  );
  return (
    <span
      className={s.pill}
      draggable={!naming}
      onDragStart={(e) => {
        e.stopPropagation();
        startPathsDrag(e, [sound.path]);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: Math.min(e.clientX, window.innerWidth - 180), y: Math.min(e.clientY, window.innerHeight - 190) });
      }}
    >
      <button type="button" className={s.hit} aria-label={`Hear ${what}`} onClick={(e) => e.detail < 2 && play(sound.path)}>
        <Icon name="play" size={8} />
        <TrackName path={sound.path} own={own} editing={naming} onDone={() => setNaming(false)} />
      </button>
      {onUse && (
        <button type="button" className={s.use} aria-label={`Use ${what}`} data-tip="Put it in" onClick={() => onUse(sound.path)}>
          <Icon name="plus" size={10} />
        </button>
      )}
      <button type="button" className={s.out} aria-label={`Throw out ${what}`} data-tip="Throw out" onClick={() => void throwOut(sound.path)}>
        <Icon name="x" size={9} />
      </button>
      {menu && (
        <span className={s.menu} role="menu" style={{ left: menu.x, top: menu.y }}>
          {item("Play", () => play(sound.path))}
          {onUse && item("Put it in", () => onUse(sound.path))}
          {item("Rename", () => setNaming(true))}
          {item(revealLabel, () => showInFolder(sound.path))}
          {item("Throw out", () => void throwOut(sound.path))}
        </span>
      )}
    </span>
  );
}

function Rows({ sounds, play, onUse }: { sounds: LooseSound[]; play(path: string): void; onUse?(path: string): void }) {
  return (
    <div className={s.rows}>
      {KINDS.map((k) => {
        const mine = sounds.filter((x) => x.kind === k.id);
        if (!mine.length) return null;
        return (
          <div key={k.id} className={s.row} role="group" aria-label={k.label}>
            <span className={s.kind}>{k.label}</span>
            <span className={s.pills}>
              {mine.map((x) => (
                <Pill key={x.path} sound={x} play={play} onUse={onUse} />
              ))}
            </span>
          </div>
        );
      })}
    </div>
  );
}

const folderFor = (sets: LooseSet[], root: string): string => {
  const first = sets.find((x) => x.sounds.length)?.sounds[0]?.path;
  return first ? first.replace(/([\\/][^\\/]*){2}$/, "") : root;
};

export interface LooseSongProps {
  song: string;
  /** The song's files on the sheet: what "Grab more" cuts from. */
  files: { path: string; role: string }[];
  play?(path: string): void;
  /** False while the song is still being listened to. */
  ready?: boolean;
}

export function LooseSong({ song, files, play = (p) => void playLoose(p), ready = true }: LooseSongProps) {
  const cutting = useLooseShelf();
  const on = useLoose((x) => x.on);
  const root = useLoose((x) => x.folder);
  const all = useLoose((x) => x.sets);
  const sets = all.filter((x) => files.some((f) => f.path === x.source));
  const sounds = sets.flatMap((x) => x.sounds);
  // songs already on the sheet from before are grabbed from too (once per file)
  const key = files.map((f) => f.path).join("|");
  const asked = useRef("");
  useEffect(() => {
    if (!ready || !on || asked.current === key) return;
    asked.current = key;
    void grabLoose(files.map((f) => ({ ...f, song })));
  }, [ready, on, key, song, files]);
  return (
    <div className={s.song}>
      <header className={s.head}>
        <b>Loose sounds</b>
        <span className={s.count}>{sounds.length || (cutting ? "cutting…" : "none yet")}</span>
        <span className={s.grow} />
        <label className={s.switch} data-tip="Cut loose sounds from every song you add">
          <input type="checkbox" checked={on} onChange={(e) => void setGrabbing(e.target.checked)} />
          Grab by itself
        </label>
        <button type="button" className={s.more} onClick={() => void grabLoose(files.map((f) => ({ ...f, song })), true)}>
          Grab more
        </button>
        {sounds.length > 0 && <ShowInFolder path={folderFor(sets, root)} />}
      </header>
      {sounds.length > 0 && <Rows sounds={sounds} play={play} />}
    </div>
  );
}

export interface LoosePickerProps {
  /** Puts a sound into the tool. */
  onUse(path: string): void;
  className?: string;
}

export function LoosePicker({ onUse, className }: LoosePickerProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useLooseShelf();
  const root = useLoose((x) => x.folder);
  const sets = useLoose((x) => x.sets);
  const songs = [...new Set(sets.filter((x) => x.sounds.length).map((x) => x.song))];
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);
  if (!songs.length) return null;
  return (
    <span ref={box} className={s.picker}>
      <button type="button" className={className ?? s.more} aria-expanded={open} onClick={() => setOpen(!open)}>
        Loose sounds
      </button>
      {open && (
        <span className={s.pop} role="dialog" aria-label="Loose sounds">
          <span className={s.head}>
            <b>From your songs</b>
            <span className={s.grow} />
            <ShowInFolder path={root} />
          </span>
          {songs.map((song) => (
            <span key={song} className={s.block}>
              <span className={s.title}>{song}</span>
              <Rows
                sounds={sets.filter((x) => x.song === song).flatMap((x) => x.sounds)}
                play={(p) => void playLoose(p)}
                onUse={(p) => {
                  setOpen(false);
                  onUse(p);
                }}
              />
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
