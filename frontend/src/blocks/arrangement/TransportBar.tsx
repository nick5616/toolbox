/** Play, where you are, tempo, loop and sound off, for one LanePlayer. */
import * as React from "react";
import { useLanePlayerState, type LanePlayer } from "./player";
import { formatLength, formatPosition, formatTime, barToSec, parsePosition } from "./fmt";
import { KeyPicker, TempoField } from "./Fields";
import "./blueprint.css";

export interface TransportBarProps {
  player: LanePlayer;
  tempoBpm: number;
  /** Given, the tempo can be typed. */
  onTempo?(bpm: number): void;
  musicalKey?: string;
  onKey?(key: string): void;
  /** What "loop" repeats (the selection, say). Without it, the whole piece. */
  loopRegion?: { from: number; to: number } | null;
  /** The loop button: off when not given a player loop. */
  children?: React.ReactNode;
  /** The piece's length, shown before there is a plan. */
  bars?: number;
  className?: string;
}

export function TransportBar({ player, tempoBpm, onTempo, musicalKey, onKey, loopRegion, children, bars, className }: TransportBarProps) {
  const s = useLanePlayerState(player);
  const position = React.useRef<HTMLInputElement>(null);
  const clock = React.useRef<HTMLSpanElement>(null);
  const tempo = React.useRef(tempoBpm);
  tempo.current = tempoBpm;

  // The position is written straight into the page: no re-render per frame.
  React.useEffect(
    () =>
      player.subscribePlayhead((bar) => {
        const el = position.current;
        if (el && document.activeElement !== el) el.value = formatPosition(bar, true);
        if (clock.current) clock.current.textContent = formatTime(barToSec(bar, tempo.current));
      }),
    [player],
  );
  React.useEffect(() => {
    if (clock.current) clock.current.textContent = formatTime(barToSec(player.bar(), tempoBpm));
  }, [player, tempoBpm]);

  const go = () => {
    const el = position.current;
    if (!el) return;
    const v = parsePosition(el.value);
    if (v !== null) player.seek(v);
    el.value = formatPosition(player.bar(), true);
  };
  const region = loopRegion ?? (s.bars > 0 ? { from: 0, to: s.bars } : null);

  return (
    <div className={["bp-transport", "bp-ink", className].filter(Boolean).join(" ")} role="group" aria-label="Transport">
      <button type="button" className="bp-btn bp-play" data-tip={s.playing ? "Pause" : "Play"} data-tip-kbd="Space" aria-label={s.playing ? "Pause" : "Play"}
        disabled={s.soundOff || !s.ready} onClick={() => void player.toggle()}>
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          {s.playing ? <path d="M2 1h3v10H2zM7 1h3v10H7z" fill="currentColor" /> : <path d="M2 1l9 5-9 5z" fill="currentColor" />}
        </svg>
      </button>
      <span className="bp-pos">
        <input ref={position} type="text" size={9} aria-label="Position: bar, beat, sixteenth" data-tip="Bar.beat.sixteenth. Type one and press Enter."
          defaultValue={formatPosition(player.bar(), true)} onBlur={go}
          onKeyDown={(e) => {
            if (e.key === "Enter") go();
            else if (e.key === "Escape") e.currentTarget.value = formatPosition(player.bar(), true);
            else return;
            e.stopPropagation();
          }} />
        <span className="bp-clock" ref={clock} />
        <span className="bp-of">of {formatLength(s.bars || bars || 0)} bars</span>
      </span>
      <button type="button" className="bp-btn" aria-pressed={!!s.loop} disabled={!region} data-tip={loopRegion ? "Repeat the selection" : "Repeat the whole piece"}
        onClick={() => player.loop(s.loop ? null : region)}>Loop</button>
      <TempoField value={tempoBpm} onChange={onTempo} />
      {musicalKey !== undefined && <KeyPicker value={musicalKey} onChange={onKey} />}
      {children}
      <span className="bp-grow" />
      {s.loading && <span className="bp-status" role="status">reading sounds…</span>}
      {s.error && <span className="bp-status bp-error" role="alert">{s.error}</span>}
      <button type="button" className="bp-btn" aria-pressed={s.soundOff} data-tip="No playback until you turn it back on" onClick={() => player.setSoundOff(!s.soundOff)}>Sound off</button>
    </div>
  );
}
