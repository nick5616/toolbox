/** The songs on the sheet: each one an ink, its files under it; loose sounds below. */
import { useEffect, useState, type DragEvent } from "react";
import { FromLibraryButton } from "@/blocks/library-picker";
import { LooseSong } from "@/blocks/loose-sounds";
import { ShowInFolder, showInFolder } from "@/blocks/show-in-folder";
import { TrackName } from "@/blocks/track-name";
import { revealLabel } from "@/lib/platform";
import { songName } from "@/lib/songName";
import { AUDIO_EXTS } from "../files";
import { useCovers } from "@/lib/covers";
import { coverOf } from "./usePressPrint";
import { firstPhrase } from "../known";
import { barMs, baseName, INK_IDS, inkHex, inkName, ROLES, trackPart, type Group, type Study } from "../model";
import { useOverprint, type Session } from "../session";
import { OverprintService } from "@/lib/api";
import { hear } from "../hear";
import { HearButton } from "./HearButton";
import { Mark } from "./Mark";
import { Moments } from "./Moments";
import { Threads } from "./Threads";
import s from "./Overprint.module.css";

const DRAG = "application/x-overprint-track";

export interface SongsRoomProps {
  session: Session;
  onChoose(loose: boolean): void;
  /** Asks for a folder and takes every song in it. */
  onFolder(): void;
  onFiles(paths: string[], loose: boolean): void;
  dropId: string;
}

const exts = AUDIO_EXTS;

/** A stem is heard from its first sound, not from the silence before it. */
function firstSoundSec(study: Study | undefined, g: Group, offsetMs: number): number {
  const bar = study ? firstPhrase(study).bar : 0;
  return bar > 0 ? Math.max(0, (barMs(g.grid, bar) + offsetMs) / 1000) : 0;
}

export function SongsRoom({ session, onChoose, onFolder, onFiles, dropId }: SongsRoomProps) {
  const doc = useOverprint((x) => x.history.present);
  const listening = useOverprint((x) => x.listening.length > 0);
  const ready = useOverprint((x) => x.ready);
  const [rest, setRest] = useState<{ group: string; paths: string[] }[]>([]);
  const files = doc.groups.flatMap((g) => g.tracks.map((t) => t.path)).join("|");
  useEffect(() => {
    let live = true;
    if (!files) return setRest([]);
    void Promise.resolve(OverprintService.Rest(useOverprint.getState().history.present as never)).then(
      (got) => live && setRest((got ?? []).map((r) => ({ group: r.group, paths: r.paths ?? [] })).filter((r) => r.paths.length)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [files]);

  if (!doc.groups.length && !doc.sounds.length) {
    return (
      <div className={`${s.paper} ${s.blank}`}>
        <Mark at="tl" />
        <Mark at="tr" />
        <Mark at="bl" />
        <Mark at="br" />
        <h2 className={s.wood}>Drop two songs on the bench</h2>
        <p>Whole songs, stems or both, or a folder full of them. Each song gets its own ink, and a print is one laid over another.</p>
        <div className={s.row}>
          <button type="button" className={`${s.key} ${s.primary}`} onClick={() => onChoose(false)} disabled={!ready}>
            Add songs…
          </button>
          <button type="button" className={s.key} onClick={onFolder} disabled={!ready} data-tip="Every song in it, however deep: one folder a song, its stems inside">
            Add a folder…
          </button>
          <FromLibraryButton exts={exts} multiple onPick={(p) => onFiles(p, false)} />
          <button type="button" className={s.key} onClick={() => onChoose(true)}>
            Add loose sounds…
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={s.songs}>
      {rest.map((r) => {
        const g = doc.groups.find((x) => x.id === r.group);
        if (!g) return null;
        return (
          <div key={r.group} className={s.rest} role="status">
            <span>
              <b>{g.name}</b> has {r.paths.length} more {r.paths.length === 1 ? "stem" : "stems"} in that folder: {r.paths.map((p) => songName(p).part || baseName(p)).join(", ")}.
            </span>
            {r.paths.map((p) => (
              <HearButton key={p} path={p} what={`${songName(p).part}, ${g.name}`}>
                {songName(p).part}
              </HearButton>
            ))}
            <button type="button" className={`${s.key} ${s.primary}`} onClick={() => void session.addSongs(r.paths)}>
              Add {r.paths.length === 1 ? "it" : "them"}
            </button>
          </div>
        );
      })}
      {doc.groups.map((g) => (
        <SongCard key={g.id} group={g} session={session} />
      ))}
      <div className={`${s.paper} ${s.blank}`} style={{ margin: 0, minHeight: 150, padding: 18 }}>
        <p>Another song, another ink.</p>
        <div className={s.row}>
          <button type="button" className={s.key} onClick={() => onChoose(false)}>
            Add songs…
          </button>
          <button type="button" className={s.key} onClick={onFolder} data-tip="Every song in it, however deep: one folder a song, its stems inside">
            Add a folder…
          </button>
          <FromLibraryButton exts={exts} multiple onPick={(p) => onFiles(p, false)} />
        </div>
        <button type="button" className={`${s.key} ${s.primary}`} disabled={listening || !doc.groups.length} onClick={() => void session.pull()}>
          Pull a print
        </button>
      </div>
      <Moments session={session} />
      <Threads session={session} />
      <section className={`${s.paper} ${s.loose}`} id={dropId} data-file-drop-target="" aria-label="Loose sounds">
        <h3 className={s.wood}>
          Sounds on the sheet
          <button type="button" className={`${s.key} ${s.small}`} onClick={() => onChoose(true)}>
            Add…
          </button>
        </h3>
        {!doc.sounds.length && <p className={s.hint}>One-shots, loops, risers, textures and vocal tags that a print may use. Drop them here.</p>}
        {doc.sounds.map((x) => (
          <div key={x.id} className={s.sound}>
            <HearButton path={x.path} what={baseName(x.path)} />
            <span className={s.fileName}>
              <TrackName path={x.path} own={baseName(x.path).replace(/\.[^.]+$/, "")} />
              <ShowInFolder path={x.path} />
            </span>
            <select className={`${s.field} ${s.select}`} aria-label={`Kind of ${baseName(x.path)}`} value={x.kind} onChange={(e) => session.editSound(x.id, { kind: e.target.value })}>
              <option value="one-shot">One-shot</option>
              <option value="loop">Loop</option>
              <option value="riser">Riser</option>
              <option value="texture">Texture</option>
              <option value="vocal-tag">Vocal tag</option>
            </select>
            {x.kind === "one-shot" ? (
              <select className={`${s.field} ${s.select}`} aria-label={`Hit of ${baseName(x.path)}`} value={x.hit} onChange={(e) => session.editSound(x.id, { hit: e.target.value })}>
                <option value="kick">Kick</option>
                <option value="snare">Snare</option>
                <option value="hat">Hat</option>
                <option value="clap">Clap</option>
                <option value="perc">Percussion</option>
                <option value="">Other</option>
              </select>
            ) : (
              <span />
            )}
            <select className={`${s.field} ${s.select}`} aria-label={`Use of ${baseName(x.path)}`} value={x.use} onChange={(e) => session.editSound(x.id, { use: e.target.value })}>
              <option value="must">Must use</option>
              <option value="can">Can use</option>
              <option value="hand">Only by hand</option>
            </select>
            <button type="button" className={`${s.key} ${s.small}`} aria-label={`Remove ${baseName(x.path)}`} onClick={() => session.removeSound(x.id)}>
              ✕
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}

function SongCard({ group: g, session }: { group: Group; session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const studies = useOverprint((x) => x.studies);
  const splitting = useOverprint((x) => x.splitting.some((y) => y.group === g.id));
  const [over, setOver] = useState(false);
  const cover = useCovers((x) => coverOf(g, x.by));
  const unreadable = useOverprint((x) => x.unreadable);
  const bad = g.tracks.filter((t) => unreadable.includes(t.path)).length;
  const heard = g.tracks.every((t) => studies.get(t.id)?.heard || studies.get(t.id)?.missing);
  const canSplit = !bad && g.tracks.length === 1 && g.tracks[0]!.role === "full-mix";
  const paths = g.tracks.map((t) => t.path);

  const drop = (e: DragEvent) => {
    const id = e.dataTransfer.getData(DRAG);
    setOver(false);
    if (!id) return;
    e.preventDefault();
    session.moveTrack(id, g.id);
  };

  return (
    <section
      className={`${s.paper} ${s.song} ${over ? s.dropping : ""}`}
      style={{ "--ink": inkHex(g.ink), ...(cover && { "--cover": `url("${cover}")` }) } as React.CSSProperties}
      data-cover={!!cover}
      aria-label={g.name}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DRAG)) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <header className={s.songHead}>
        <input className={s.songName} value={g.name} title={g.name} aria-label="Song name" onChange={(e) => session.editGroup(g.id, { name: e.target.value }, `name:${g.id}`)} />
        <select value={g.ink} aria-label={`Ink for ${g.name}`} onChange={(e) => session.editGroup(g.id, { ink: e.target.value, inkBy: "hand" })}>
          {g.ink.startsWith("#") && <option value={g.ink}>{g.inkBy === "art" ? "Album art" : "Own colour"}</option>}
          {INK_IDS.map((i) => (
            <option key={i} value={i}>
              {inkName(i)}
            </option>
          ))}
        </select>
      </header>
      <div className={s.songMeta}>
        {g.grid.bpm > 0 ? (
          <>
            <span className={s.num}>{Math.round(g.grid.bpm * 10) / 10} BPM</span>
            <span>{g.key || "no key"}</span>
            <span className={`${s.stamp} ${g.grid.confirmed ? "" : s.stampOut}`}>{g.grid.confirmed ? "Beat checked" : "Beat found by ear"}</span>
          </>
        ) : (
          <span className={s.dim}>{bad ? "Can’t read this file" : heard ? "No beat found" : "Listening…"}</span>
        )}
        {g.hitsOnly && <span className={s.dim}>{g.grid.problem === "not-4-4" ? "Not in 4/4" : "The tempo drifts"}: only its hits and textures are used until you set the grid.</span>}
      </div>
      <ul className={s.files}>
        {g.tracks.map((t) => (
          <li
            key={t.id}
            className={s.file}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(DRAG, t.id);
              e.dataTransfer.effectAllowed = "move";
            }}
          >
            <HearButton path={t.path} from={firstSoundSec(studies.get(t.id), g, t.offsetMs)} what={`${trackPart(paths, t.path) || "the whole song"}, ${g.name}`} />
            <span className={s.fileName}>
              <TrackName path={t.path} own={trackPart(paths, t.path) || "Whole song"} />
              {studies.get(t.id)?.missing ? " (missing)" : unreadable.includes(t.path) ? " (unreadable)" : ""}
            </span>
            <select className={`${s.field} ${s.select}`} aria-label={`Role of ${baseName(t.path)}`} value={t.role} onChange={(e) => session.editTrack(t.id, { role: e.target.value })}>
              {ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
            <select
              className={`${s.field} ${s.select}`}
              style={{ width: 50 }}
              aria-label={`Move or remove ${baseName(t.path)}`}
              value=""
              onChange={(e) => (e.target.value === "folder" ? showInFolder(t.path) : e.target.value === "remove" ? session.removeTrack(t.id) : session.moveTrack(t.id, e.target.value))}
            >
              <option value="">⋯</option>
              {doc.groups
                .filter((o) => o.id !== g.id)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    Move to {o.name}
                  </option>
                ))}
              {g.tracks.length > 1 && <option value="new">Make it its own song</option>}
              <option value="folder">{revealLabel}</option>
              <option value="remove">Take off the sheet</option>
            </select>
          </li>
        ))}
      </ul>
      <LooseSong song={g.name} files={g.tracks.map((t) => ({ path: t.path, role: t.role }))} ready={heard && !bad} play={(p) => void hear(`loose:${p}`, p)} />
      <footer className={s.songFoot}>
        {canSplit && (
          <button type="button" className={s.key} disabled={splitting} onClick={() => void session.split(g.id)}>
            {splitting ? "Splitting…" : "Split into stems"}
          </button>
        )}
        <button
          type="button"
          className={s.key}
          disabled={!g.grid.bpm}
          onClick={() => {
            useOverprint.setState({ group: g.id, room: "register" });
          }}
        >
          {g.grid.confirmed ? "Line it up again" : "Line up the beat"}
        </button>
        {(g.hitsOnly || g.tracks.some((t) => t.role === "drums")) && (
          <button type="button" className={s.key} data-tip="Its cleanest drum hits, as one-shots for the pattern, and a texture" onClick={() => void session.cutHits(g.id)}>
            Cut its hits
          </button>
        )}
        <button type="button" className={s.key} onClick={() => session.removeGroup(g.id)}>
          Remove
        </button>
      </footer>
    </section>
  );
}
