/** The bench under the cabinet: what goes in (your file, or the note pads), and what comes out (record, run the file through). */
import { LoosePicker } from "@/blocks/loose-sounds";
import { ShowInFolder } from "@/blocks/show-in-folder";
import { useEffect, useRef, useState } from "react";
import { FromLibraryButton } from "@/blocks/library-picker";
import { Button, Icon } from "@/components";
import { AUDIO_EXTS } from "../files";
import { title } from "../files";
import { PAD_NOTES } from "../loops";
import { Strip } from "./Strip";
import type { Source } from "../plan";
import s from "./SourceBar.module.css";

export const PAD_KEYS = ["a", "s", "d", "f", "g", "h", "j", "k"];
const NOTE = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

export interface SourceBarProps {
  source: Source;
  playing: boolean;
  busy: string;
  recording: number | null;
  rendering: boolean;
  /** How far the file has got through, 0..1. */
  progress: number;
  tail: number;
  /** The last pad struck from the keys, and when (to light it). */
  struck: { note: number; at: number };
  onToggle(): void;
  overview(n: number): Float32Array;
  position(): number;
  onSeek(sec: number): void;
  onLoop(range: [number, number] | null): void;
  onChoose(): void;
  onFile(path: string): void;
  onNoFile(): void;
  onPad(note: number): void;
  onRecord(): void;
  onRender(): void;
  onTail(sec: number): void;
}

export function SourceBar(p: SourceBarProps) {
  const file = p.source.file;
  const earlier = p.source.recent.filter((x) => x !== file?.path);
  const [lit, setLit] = useState(0);
  const timer = useRef(0);
  const flash = (note: number) => {
    setLit(note);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setLit(0), 220);
  };
  useEffect(() => {
    if (p.struck.at) flash(p.struck.note);
  }, [p.struck]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <div className={s.bench}>
      <button type="button" className={s.play} data-on={p.playing} aria-label={p.playing ? "Stop" : "Play"} data-tip={file ? (p.playing ? "Stop (Space)" : "Play (Space)") : "Put a sound in first"} disabled={!file} onClick={p.onToggle}>
        <Icon name={p.playing ? "square" : "play"} size={20} />
      </button>

      <div className={s.source}>
        <div className={s.row} role="group" aria-label="What goes in">
          {file ? (
            <span className={s.file} data-tip={file.path}>
              <Icon name="audio-lines" size={14} />
              <span className={s.fileName}>{file.name}</span>
              <span className={s.meta}>{file.bpm > 0 ? `${Math.round(file.bpm)} BPM${file.key ? ` · ${file.key}` : ""}` : "finding the beat…"}</span>
              <ShowInFolder path={file.path} />
              <button type="button" aria-label="Take the file out" data-tip="Take it out" onClick={p.onNoFile}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ) : (
            <span className={s.or}>Drop a song anywhere on the cabinet, or play the pads.</span>
          )}
          <Button size="sm" variant="secondary" icon="folder-open" data-tip="A sound or video file of your own. Dropping one on the window works too" onClick={p.onChoose}>
            {file ? "Another…" : "Your file…"}
          </Button>
          <FromLibraryButton exts={AUDIO_EXTS} multiple={false} iconOnly onPick={(paths) => p.onFile(paths[0]!)} />
          <LoosePicker onUse={p.onFile} />
          {earlier.length > 0 && (
            <select className={s.recent} aria-label="Files you used before" data-tip="Files you used before" value="" onChange={(e) => e.target.value && p.onFile(e.target.value)}>
              <option value="">Recent</option>
              {earlier.map((x) => (
                <option key={x} value={x}>
                  {title(x)}
                </option>
              ))}
            </select>
          )}
          {p.busy && <span className={s.busy}>{p.busy}…</span>}
        </div>
        {file ? <Strip key={file.path} seconds={file.seconds} loop={p.source.loop} overview={p.overview} position={p.position} onSeek={p.onSeek} onLoop={p.onLoop} /> : null}
        <div className={s.pads} role="group" aria-label="Note pads">
          {PAD_NOTES.map((n, i) => (
            <button
              key={n}
              type="button"
              className={s.pad}
              data-lit={lit === n}
              aria-label={`Note ${NOTE[n % 12]}, key ${PAD_KEYS[i]!.toUpperCase()}`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                flash(n);
                p.onPad(n);
              }}
              onClick={(e) => {
                // keyboard activation only: a pointer already struck on the way down
                if (e.detail === 0) {
                  flash(n);
                  p.onPad(n);
                }
              }}
            >
              <b>{NOTE[n % 12]}</b>
              <kbd>{PAD_KEYS[i]!.toUpperCase()}</kbd>
            </button>
          ))}
        </div>
      </div>

      <div className={s.out}>
        <button type="button" className={s.rec} data-on={p.recording !== null} aria-pressed={p.recording !== null} data-tip="Record what you hear into your library (R)" onClick={p.onRecord}>
          <i aria-hidden="true" />
          {p.recording === null ? "Record" : `Stop ${clock(p.recording)}`}
        </button>
        <div className={s.row}>
          <Button size="sm" variant="secondary" icon="wand-sparkles" loading={p.rendering} disabled={!file || p.rendering} data-tip={file ? "Put the whole file through these effects, at full quality" : "Put a file in first"} onClick={p.onRender}>
            {p.rendering ? `Running ${Math.round(p.progress * 100)}%` : "Run file through"}
          </Button>
          <label className={s.tail} data-tip="Seconds of echo and ring kept after the file ends">
            +
            <input type="number" min={0} max={30} step={1} value={p.tail} aria-label="Seconds of tail" disabled={!file} onChange={(e) => p.onTail(Math.max(0, Math.min(30, Number(e.target.value) || 0)))} />s
          </label>
        </div>
      </div>
    </div>
  );
}
