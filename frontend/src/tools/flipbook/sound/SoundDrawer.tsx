/**
 * The Sound drawer (Phase 22 SPEC §1.6): a Music lane and four sound lanes laid
 * out on the reel's frame columns, the bin (this flipbook's sounds), the kit,
 * recording (count-in, record over playback) and import. Lanes are monophonic:
 * a cue sounds to its end or until the next cue on its lane.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { toast } from "@/components";
import { pickFromLibrary } from "@/blocks/library-picker";
import { useAppWindow } from "@/desktop/window/context";
import { useKeepAwake } from "@/desktop/window/hooks";
import type { KitSound, Player, Recorder } from "@/flipbook/api";
import { CameraError, SOUND_LANES, type FlipSound } from "@/flipbook/types";
import { FilesService, FlipbookService } from "@/lib/api";
import { displayText } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import { DeviceErrorPanel } from "../shoot/DeviceError";
import { useDeviceLive } from "../shoot/liveStore";
import { Badge, Button, Slider, Tray, TraySeparator } from "../ui";
import { useFlipDoc } from "./docAccess";
import { engine, toBase64 } from "./engine";
import {
  MAX_GAIN,
  asSound,
  MAX_SOUNDS,
  MAX_SOUND_MS,
  MIN_GAIN,
  clock,
  cueSpans,
  frameIndexOf,
  moveCue,
  mutedLanes,
  nudgeCue,
  placeCue,
  removeCue,
  setCueGain,
  setLaneMuted,
  setSoundOff,
  soundOff,
} from "./lanes";
import styles from "./SoundDrawer.module.css";

/** Width of one frame column, in px. */
export const COL = 32;
export const AUDIO_EXTS = [".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg", ".opus"] as const;
const MIME_SOUND = "application/x-flipbook-sound";
const MIME_CUE = "application/x-flipbook-cue";
const MAX_RECORD_MS = MAX_SOUND_MS;
const SELECT_MUSIC = "music";

const baseName = (p: string): string => (p.split(/[\\/]+/).filter(Boolean).pop() ?? p).replace(/\.[^.]+$/, "");

type Rec = { phase: "idle" } | { phase: "count"; n: number } | { phase: "rec"; ms: number; level: number };

export interface SoundDrawerProps {
  projectId: string;
  onClose(): void;
}

export function SoundDrawer({ projectId, onClose }: SoundDrawerProps) {
  const { doc, edit, currentFrame } = useFlipDoc();
  const setMicLive = useDeviceLive((s) => s.setMic);
  const docRef = useRef(doc);
  docRef.current = doc;
  const editRef = useRef(edit);
  editRef.current = edit;
  const frameRef = useRef(currentFrame);
  frameRef.current = currentFrame;

  const [lane, setLane] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [countIn, setCountIn] = useState(true);
  const [over, setOver] = useState(false);
  const [rec, setRec] = useState<Rec>({ phase: "idle" });
  const [micError, setMicError] = useState<CameraError | null>(null);
  const [tooLong, setTooLong] = useState<{ path: string; name: string; ms: number } | null>(null);
  const [announce, setAnnounce] = useState("");

  // A new current frame (playing, clicking the reel) drops the picked column.
  useEffect(() => setPicked(null), [currentFrame]);

  const n = doc?.frames.length ?? 0;
  const targetFrame = Math.max(0, Math.min(n - 1, picked ?? currentFrame));
  const spans = useMemo(() => (doc ? cueSpans(doc) : []), [doc]);
  const muted = doc ? mutedLanes(doc) : [];
  const off = doc ? soundOff(doc) : false;
  const soundById = useMemo(() => new Map((doc?.sounds ?? []).map((s) => [s.id, s])), [doc]);

  /** Applies a pure edit to the latest document (async code must not use a stale one). */
  const apply = useCallback((fn: (d: NonNullable<typeof doc>) => NonNullable<typeof doc> | null, label: string): boolean => {
    const d = docRef.current;
    if (!d) return false;
    const next = fn(d);
    if (!next) return false;
    editRef.current(next, label);
    return true;
  }, []);

  const limitToast = () => toast({ title: "This flipbook is full — it holds up to 32 sounds and 2000 cues", tone: "warn" });

  // ── placing ──────────────────────────────────────────────────────────────
  const placeAt = useCallback(
    (soundId: string, laneIx: number, frameIx: number, sound?: FlipSound) => {
      const d = docRef.current;
      const frame = d?.frames[frameIx];
      if (!d || !frame) return;
      const res = placeCue(d, { lane: laneIx, frameId: frame.id, soundId, sound });
      if (!res) return limitToast();
      editRef.current(res.doc, "Place sound");
      setSelected(res.cue.id);
      setAnnounce(`Placed ${soundById.get(soundId)?.name ?? sound?.name ?? "sound"} on lane ${laneIx + 1} at frame ${frameIx + 1}`);
    },
    [soundById],
  );

  const placeKit = async (kit: KitSound) => {
    const d = docRef.current;
    if (!d || busy) return;
    let sound = d.sounds.find((s) => s.kind === "kit" && s.kitId === kit.id);
    setBusy(true);
    try {
      if (!sound) {
        if (d.sounds.length >= MAX_SOUNDS) return limitToast();
        const wav = engine.encodeWav(engine.renderKit(kit.id), 48000, 1);
        sound = asSound(await FlipbookService.SaveSound(projectId, kit.name, "kit", kit.id, "", toBase64(wav)));
      }
      placeAt(sound.id, lane, targetFrame, sound);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  // ── dragging ─────────────────────────────────────────────────────────────
  const frameAt = (e: DragEvent | MouseEvent, el: HTMLElement): number => {
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(n - 1, Math.floor((e.clientX - r.left) / COL)));
  };
  const onDragOverTrack = (e: DragEvent) => {
    const t = Array.from(e.dataTransfer.types ?? []);
    if (t.includes(MIME_SOUND) || t.includes(MIME_CUE)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = t.includes(MIME_CUE) ? "move" : "copy";
    }
  };
  const onDropTrack = (laneIx: number) => (e: DragEvent<HTMLDivElement>) => {
    const frameIx = frameAt(e, e.currentTarget);
    const soundId = e.dataTransfer.getData(MIME_SOUND);
    const cueId = e.dataTransfer.getData(MIME_CUE);
    if (soundId) {
      e.preventDefault();
      setLane(laneIx);
      placeAt(soundId, laneIx, frameIx);
    } else if (cueId) {
      e.preventDefault();
      const frame = docRef.current?.frames[frameIx];
      if (frame && apply((d) => moveCue(d, cueId, laneIx, frame.id), "Move sound")) setSelected(cueId);
    }
  };

  // ── cue keyboard ─────────────────────────────────────────────────────────
  const onCueKey = (cueId: string) => (e: KeyboardEvent) => {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      apply((d) => removeCue(d, cueId), "Remove sound");
      setSelected("");
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      apply((d) => nudgeCue(d, cueId, e.key === "ArrowLeft" ? -1 : 1), "Move sound");
    }
  };

  // ── import ───────────────────────────────────────────────────────────────
  const importPaths = async (paths: string[]) => {
    setBusy(true);
    try {
      for (const path of paths) {
        const { samples, durationMs } = await engine.decodeFile(path);
        if (durationMs > MAX_SOUND_MS) {
          setTooLong({ path, name: baseName(path), ms: durationMs });
          continue;
        }
        if ((docRef.current?.sounds.length ?? 0) >= MAX_SOUNDS) return limitToast();
        const wav = engine.encodeWav(samples, 48000, 1);
        const sound = asSound(await FlipbookService.SaveSound(projectId, baseName(path), "imported", "", path, toBase64(wav)));
        apply((d) => ({ ...d, sounds: [...d.sounds, sound] }), "Import sound");
      }
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  const importNative = async () => {
    try {
      const paths = await FilesService.PickWith("Import a sound", [...AUDIO_EXTS], true);
      if (paths && paths.length > 0) await importPaths(paths);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };
  const importLibrary = async () => {
    const paths = await pickFromLibrary({ title: "Import a sound from the Library", exts: AUDIO_EXTS, multiple: true });
    if (paths.length > 0) await importPaths(paths);
  };

  // ── music ────────────────────────────────────────────────────────────────
  const setMusicFrom = async (path: string) => {
    setBusy(true);
    try {
      const music = await FlipbookService.SetMusic(projectId, path);
      apply((d) => ({ ...d, music }), "Set music");
      setTooLong(null);
      setSelected(SELECT_MUSIC);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  const musicNative = async () => {
    try {
      const paths = await FilesService.PickWith("Choose music", [...AUDIO_EXTS], false);
      const p = paths?.[0];
      if (p) await setMusicFrom(p);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };
  const musicLibrary = async () => {
    const p = (await pickFromLibrary({ title: "Choose music from the Library", exts: AUDIO_EXTS, multiple: false }))[0];
    if (p) await setMusicFrom(p);
  };

  // ── recording ────────────────────────────────────────────────────────────
  const recRef = useRef<Recorder | null>(null);
  const playerRef = useRef<Player | null>(null);
  const timersRef = useRef<{ count?: ReturnType<typeof setTimeout>; tick?: ReturnType<typeof setInterval> }>({});
  const sessionRef = useRef({ startFrame: 0, lane: 0, over: false, startedAt: 0 });
  const finishing = useRef(false);

  const clearTimers = () => {
    clearTimeout(timersRef.current.count);
    clearInterval(timersRef.current.tick);
    timersRef.current = {};
  };

  const stopPlayer = () => {
    playerRef.current?.stop();
    playerRef.current?.dispose();
    playerRef.current = null;
  };

  /** Leaves recording without keeping anything (unmount, errors). */
  const abortRecording = useCallback(() => {
    clearTimers();
    recRef.current?.cancel();
    recRef.current = null;
    stopPlayer();
    setMicLive(false);
    setRec({ phase: "idle" });
  }, [setMicLive]);

  const finishRecording = async () => {
    const r = recRef.current;
    if (!r || finishing.current) return;
    finishing.current = true;
    clearTimers();
    stopPlayer();
    recRef.current = null;
    try {
      const wav = await r.stop();
      setMicLive(false);
      setRec({ phase: "idle" });
      const d = docRef.current;
      if (!d) return;
      const k = d.sounds.filter((s) => s.kind === "recorded").length + 1;
      if (d.sounds.length >= MAX_SOUNDS) return limitToast();
      const sound = asSound(await FlipbookService.SaveSound(projectId, `Recording ${k}`, "recorded", "", "", toBase64(wav)));
      const s = sessionRef.current;
      const frame = docRef.current?.frames[s.startFrame];
      const res = s.over && frame && docRef.current ? placeCue(docRef.current, { lane: s.lane, frameId: frame.id, soundId: sound.id, sound }) : null;
      if (res) {
        editRef.current(res.doc, "Record sound");
        setSelected(res.cue.id);
        setAnnounce(`Recorded ${sound.name} onto lane ${s.lane + 1} at frame ${s.startFrame + 1}`);
      } else {
        apply((dd) => ({ ...dd, sounds: [...dd.sounds, sound] }), "Record sound");
        setAnnounce(`Recorded ${sound.name}`);
      }
    } catch (e) {
      setMicLive(false);
      setRec({ phase: "idle" });
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      finishing.current = false;
    }
  };
  const finishRef = useRef(finishRecording);
  finishRef.current = finishRecording;

  const beginCapture = async () => {
    const d = docRef.current;
    if (!d) return;
    const r = engine.createRecorder({ maxMs: MAX_RECORD_MS });
    recRef.current = r;
    try {
      await r.start();
    } catch (e) {
      recRef.current = null;
      setRec({ phase: "idle" });
      setMicError(e instanceof CameraError ? e : new CameraError("failed", e instanceof Error ? e.message : String(e)));
      return;
    }
    if (recRef.current !== r) {
      r.cancel();
      return;
    }
    setMicLive(true);
    const s = sessionRef.current;
    if (s.over) {
      const p = engine.createPlayer(d, projectId);
      playerRef.current = p;
      p.play(s.startFrame);
    }
    s.startedAt = Date.now();
    setRec({ phase: "rec", ms: 0, level: 0 });
    timersRef.current.tick = setInterval(() => {
      const ms = Date.now() - sessionRef.current.startedAt;
      const cur = recRef.current;
      if (!cur) return;
      if (!cur.live || ms >= MAX_RECORD_MS) {
        void finishRef.current();
        return;
      }
      setRec({ phase: "rec", ms, level: cur.level() });
    }, 100);
  };

  const startRecording = () => {
    if (rec.phase !== "idle" || !docRef.current) return;
    setMicError(null);
    sessionRef.current = { startFrame: targetFrame, lane, over, startedAt: 0 };
    if (!countIn) {
      void beginCapture();
      return;
    }
    const step = (k: number) => {
      setRec({ phase: "count", n: k });
      timersRef.current.count = setTimeout(() => (k > 1 ? step(k - 1) : void beginCapture()), 1000);
    };
    step(3);
  };

  // Leaving the drawer (or the tool) never leaves the microphone on; a hidden window ends the take.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden" && recRef.current) void finishRef.current();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      abortRecording();
    };
  }, [abortRecording]);

  // A minimised, asleep or covered desktop window ends the take too (Phase 28 §0.4).
  const win = useAppWindow();
  const outOfSight = win ? !win.visible || win.minimized : false;
  useEffect(() => {
    if (outOfSight && recRef.current) void finishRef.current();
  }, [outOfSight]);
  useKeepAwake(rec.phase === "rec" ? "Recording" : null);

  if (!doc) return null;

  const micOk = engine.supports("microphone");
  const recording = rec.phase !== "idle";
  const music = doc.music ?? null;
  const selCue = doc.cues.find((c) => c.id === selected);
  const selSpan = spans.find((s) => s.cue.id === selected);
  const trackW = Math.max(1, n) * COL;

  return (
    <section className={styles.root} role="region" aria-label="Sound" data-testid="sound-drawer" style={{ ["--col" as string]: `${COL}px` }}>
      <div className={styles.head}>
        <Tray label="Sound tools">
          <Button icon={off ? "volume-x" : "volume-2"} tip={off ? "Turn the sound on for the preview" : "Turn the sound off for the preview"} pressed={!off} onClick={() => apply((d) => setSoundOff(d, !soundOff(d)), "Sound on/off")}>
            Sound {off ? "off" : "on"}
          </Button>
          <TraySeparator />
          {recording ? (
            <Button
              icon="square"
              variant="danger"
              tip={rec.phase === "count" ? "Cancel before recording starts" : "Stop recording and keep it"}
              onClick={() => (rec.phase === "count" ? abortRecording() : void finishRecording())}
            >
              {rec.phase === "count" ? `Recording in ${rec.n}…` : `Stop ${clock(rec.ms)}`}
            </Button>
          ) : (
            <Button icon="mic" tip="Record a sound with the microphone (up to a minute)" disabled={!micOk || busy} reason={!micOk ? "This window can't use a microphone" : "Busy"} onClick={startRecording}>
              Record
            </Button>
          )}
          <Button tip="Count 3-2-1 before recording" pressed={countIn} onClick={() => setCountIn((v) => !v)} disabled={recording}>
            3-2-1
          </Button>
          <Button tip="Play from this frame while you record, then place the recording on the lane" pressed={over} onClick={() => setOver((v) => !v)} disabled={recording}>
            Over playback
          </Button>
          {rec.phase === "rec" ? (
            <>
              <Badge kind="live" tip="The microphone is on. It stops when you stop recording.">
                Mic on
              </Badge>
              <div className={styles.meter} role="meter" aria-label="Level" aria-valuemin={0} aria-valuemax={1} aria-valuenow={Number(rec.level.toFixed(2))}>
                <div className={styles.meterFill} style={{ width: `${Math.round(Math.min(1, rec.level) * 100)}%` }} />
              </div>
            </>
          ) : null}
          <TraySeparator />
          <Button icon="plus" tip="Add a sound file (up to a minute) to the bin" disabled={busy || recording} onClick={() => void importNative()}>
            Import
          </Button>
          <Button icon="history" tip="Add a sound from files Toolbox already made" disabled={busy || recording} onClick={() => void importLibrary()}>
            From Library…
          </Button>
        </Tray>
        <Button icon="x" variant="ghost" tip="Close the sound drawer" kbd="M" onClick={onClose} />
      </div>

      {micError ? <DeviceErrorPanel kind="microphone" error={micError} onRetry={startRecording} /> : null}
      {tooLong ? (
        <div className={styles.notice} role="status">
          <span>
            {displayText(tooLong.name)} is {clock(tooLong.ms)} long. A sound is up to a minute.
          </span>
          <Button tip="Use this file as the flipbook's music instead" variant="primary" onClick={() => void setMusicFrom(tooLong.path)}>
            Use as music
          </Button>
          <Button tip="Leave it out" variant="ghost" onClick={() => setTooLong(null)}>
            Dismiss
          </Button>
        </div>
      ) : null}

      <div className={styles.body}>
        <aside className={styles.bin} aria-label="Sounds">
          <h3 className={styles.h}>Bin</h3>
          {doc.sounds.length === 0 ? (
            <p className={styles.dim}>Record, import or press a kit sound to fill the bin.</p>
          ) : (
            <ul className={styles.binList}>
              {doc.sounds.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className={styles.binItem}
                    draggable
                    data-sound-id={s.id}
                    data-tip={`${s.name} (${clock(s.durationMs)}). Press to put it on lane ${lane + 1} at frame ${targetFrame + 1}, or drag it onto a lane`}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(MIME_SOUND, s.id);
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    onClick={() => placeAt(s.id, lane, targetFrame)}
                  >
                    <span className={styles.binName}>{displayText(s.name)}</span>
                    <span className={styles.binDur}>{clock(s.durationMs)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <h3 className={styles.h}>Kit</h3>
          <div className={styles.kit} role="group" aria-label="Sound kit">
            {engine.KIT.map((k) => (
              <button key={k.id} type="button" className={styles.kitBtn} data-group={k.group} data-tip={`${k.name}: put it on lane ${lane + 1} at frame ${targetFrame + 1}`} aria-disabled={busy || undefined} onClick={() => void placeKit(k)}>
                {k.name}
              </button>
            ))}
          </div>
        </aside>

        <div className={styles.scroller}>
          <div className={styles.rows} style={{ width: `calc(var(--label-w) + ${trackW}px)` }}>
            <div className={styles.row}>
              <div className={styles.label}>
                <span className={styles.laneName}>Frame</span>
              </div>
              <div className={styles.ruler} style={{ width: trackW }} aria-hidden="true">
                {doc.frames.map((f, i) => (
                  <span key={f.id} className={i === currentFrame ? styles.rulerNow : undefined}>
                    {i + 1}
                  </span>
                ))}
              </div>
            </div>

            <div className={styles.row}>
              <div className={styles.label}>
                <span className={styles.laneName}>Music</span>
              </div>
              <div className={styles.track} style={{ width: trackW }} data-testid="lane-music">
                {music ? (
                  <button type="button" className={`${styles.music} ${selected === SELECT_MUSIC ? styles.sel : ""}`} style={{ width: trackW - 2 }} data-tip={`${music.name} (${clock(music.durationMs)}), starts at ${clock(music.offsetMs)}`} onClick={() => setSelected(SELECT_MUSIC)}>
                    {displayText(music.name)}
                  </button>
                ) : (
                  <div className={styles.addMusic}>
                    <Button tip="Choose one song for the whole flipbook" disabled={busy} onClick={() => void musicNative()}>
                      Add music…
                    </Button>
                    <Button tip="Choose a song from files Toolbox already made" disabled={busy} onClick={() => void musicLibrary()}>
                      From Library…
                    </Button>
                  </div>
                )}
              </div>
            </div>

            {Array.from({ length: SOUND_LANES }, (_, li) => (
              <div className={styles.row} key={li}>
                <div className={styles.label}>
                  <button type="button" className={`${styles.laneBtn} ${lane === li ? styles.laneOn : ""}`} aria-pressed={lane === li} data-tip={`Put new sounds on lane ${li + 1}`} onClick={() => setLane(li)}>
                    Lane {li + 1}
                  </button>
                  <button type="button" className={styles.muteBtn} aria-pressed={muted[li] === true} aria-label={`Mute lane ${li + 1}`} data-tip={muted[li] ? `Unmute lane ${li + 1}` : `Mute lane ${li + 1}`} onClick={() => apply((d) => setLaneMuted(d, li, !mutedLanes(d)[li]), "Mute lane")}>
                    {muted[li] ? "Muted" : "Mute"}
                  </button>
                </div>
                <div
                  className={`${styles.track} ${muted[li] ? styles.mutedTrack : ""}`}
                  style={{ width: trackW }}
                  data-testid={`lane-${li}`}
                  onDragOver={onDragOverTrack}
                  onDrop={onDropTrack(li)}
                  onClick={(e) => {
                    setLane(li);
                    setPicked(frameAt(e, e.currentTarget));
                    setSelected("");
                  }}
                >
                  <div className={styles.playCol} style={{ left: currentFrame * COL, width: COL }} aria-hidden="true" />
                  {lane === li ? <div className={styles.pickCol} style={{ left: targetFrame * COL, width: COL }} aria-hidden="true" /> : null}
                  {spans
                    .filter((s) => s.cue.lane === li)
                    .map((s) => {
                      const sn = soundById.get(s.cue.sound)?.name ?? "Sound";
                      return (
                        <button
                          key={s.cue.id}
                          type="button"
                          className={`${styles.cue} ${selected === s.cue.id ? styles.sel : ""} ${s.cutOff ? styles.cut : ""}`}
                          style={{ left: s.start * COL, width: s.span * COL - 2 }}
                          draggable
                          data-cue-id={s.cue.id}
                          aria-label={`${sn}, lane ${li + 1}, frame ${s.start + 1}, ${s.cue.gain} dB`}
                          data-tip={`${sn} at frame ${s.start + 1}. Delete removes it; arrow keys move it a frame`}
                          onDragStart={(e) => {
                            e.dataTransfer.setData(MIME_CUE, s.cue.id);
                            e.dataTransfer.effectAllowed = "move";
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected(s.cue.id);
                            setLane(li);
                          }}
                          onFocus={() => setSelected(s.cue.id)}
                          onKeyDown={onCueKey(s.cue.id)}
                        >
                          {displayText(sn)}
                        </button>
                      );
                    })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className={styles.inspector}>
        {selCue && selSpan ? (
          <>
            <span className={styles.inspName}>
              {displayText(soundById.get(selCue.sound)?.name ?? "Sound")} · lane {selCue.lane + 1} · frame {frameIndexOf(doc, selCue.frame) + 1}
            </span>
            <Slider label="Loudness" value={selCue.gain} min={MIN_GAIN} max={MAX_GAIN} step={1} format={(v) => `${v > 0 ? "+" : ""}${v} dB`} tip="How loud this cue is, from -24 to +12 dB" onChange={(v) => apply((d) => setCueGain(d, selCue.id, v), "Sound loudness")} />
            <Button icon="trash-2" variant="danger" tip="Take this cue off the lane" kbd="Delete" onClick={() => (apply((d) => removeCue(d, selCue.id), "Remove sound"), setSelected(""))}>
              Remove
            </Button>
          </>
        ) : selected === SELECT_MUSIC && music ? (
          <>
            <span className={styles.inspName}>{displayText(music.name)}</span>
            <Slider
              label="Start at"
              value={Math.round(music.offsetMs / 1000)}
              min={0}
              max={Math.max(0, Math.floor(music.durationMs / 1000))}
              step={1}
              format={(v) => clock(v * 1000)}
              tip="Where in the song it starts, so it can begin at the chorus"
              onChange={(v) => apply((d) => (d.music ? { ...d, music: { ...d.music, offsetMs: Math.min(v * 1000, d.music.durationMs) } } : d), "Music start")}
            />
            <Slider label="Loudness" value={music.gain} min={MIN_GAIN} max={MAX_GAIN} step={1} format={(v) => `${v > 0 ? "+" : ""}${v} dB`} tip="How loud the music is, from -24 to +12 dB" onChange={(v) => apply((d) => (d.music ? { ...d, music: { ...d.music, gain: v } } : d), "Music loudness")} />
            <Button icon="trash-2" variant="danger" tip="Take the music off this flipbook" onClick={() => (apply((d) => ({ ...d, music: null }), "Remove music"), setSelected(""))}>
              Remove music
            </Button>
          </>
        ) : (
          <span className={styles.dim}>
            Lane {lane + 1}, frame {targetFrame + 1}. Press a sound to put it there, or drag it onto a lane.
          </span>
        )}
      </div>
      <div className={styles.sr} role="status" aria-live="polite">
        {announce}
      </div>
    </section>
  );
}
