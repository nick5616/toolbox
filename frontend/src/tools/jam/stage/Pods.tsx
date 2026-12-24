/**
 * The channels, as things on the edge of the stage: side A on the left, side B
 * on the right, each a small vessel showing its sound's own body, threaded to
 * the organ it feeds. Click mutes, drag up or down is its level, drag across to
 * the other edge changes sides.
 */
import { ShowInFolder } from "@/blocks/show-in-folder";
import { useRef, useState } from "react";
import { BodyCanvas, type BodyData } from "@/blocks/bodies";
import { organWords, type Genome, type Palette, type RGB, type SystemKind } from "@/blocks/looks/body";
import { IconButton } from "@/components";
import { useCover } from "@/lib/covers";
import { control, format } from "../controls";
import { mix, streamOf, useMembers, useMix, useStopped } from "../mix/board";
import type { Stream } from "../mix/types";
import { jamBoard, songOfSide, useJam, type Channel } from "../store";
import { mute } from "./Creature";
import { stage } from "./shared";
import type { Heard } from "./useGenome";
import s from "./stage.module.css";

const SYSTEM_COLOR: Record<SystemKind, (p: Palette) => RGB> = { mantle: (p) => p.warm, plates: (p) => p.plate, heart: (p) => p.heart, limbs: (p) => p.limb, frills: (p) => p.extra, crown: (p) => p.hot, halo: (p) => p.extra, lace: (p) => p.plate };

export const organColor = (g: Genome | null, id: string): string => {
  const o = g?.organs.find((x) => x.stem === id);
  if (!g || !o) return "#aab4d8";
  const c = SYSTEM_COLOR[o.system](g.palette);
  return `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`;
};

/** A song's cover as the value of a CSS `background-image`, or undefined while it has none. */
const useArt = (stems: readonly Channel[]): string | undefined => {
  const url = useCover(stems.map((c) => c.path));
  return url ? `url(${JSON.stringify(url)})` : undefined;
};

function Pod({ c, genome, heard, index }: { c: Channel; genome: Genome | null; heard?: Heard; index: number }) {
  const muted = useJam((j) => (j.values[`${c.id}/mute`] ?? 0) >= 0.5 || (j.values[`${c.side}/mute`] ?? 0) >= 0.5);
  const solo = useJam((j) => (j.values[`${c.id}/solo`] ?? 0) >= 0.5);
  const gain = useJam((j) => j.values[`${c.id}/gain`]) ?? c.gainDb;
  const drag = useRef<{ x: number; y: number; gain: number; moved: "" | "level" | "side" } | null>(null);
  const [asking, setAsking] = useState(false);
  const board = jamBoard();
  const def = control("gain")!;
  const color = organColor(genome, c.id);
  stage.colors.set(c.id, color);
  const organ = genome ? organWords(genome, c.id) : "";
  const other = c.side === "a" ? "b" : "a";
  const setGain = (db: number) => board.set(c.id, "gain", Math.round(Math.max(def.min, Math.min(def.max, db)) * 2) / 2);
  const level = Math.max(0, Math.min(1, (gain - def.min) / (def.max - def.min)));

  return (
    <li className={s.pod} data-muted={muted || undefined} data-missing={c.missing || undefined} style={{ "--organ": color, "--level": level } as React.CSSProperties}>
      <button
        type="button"
        ref={(el) => {
          if (el) stage.pods.set(c.id, el);
          else stage.pods.delete(c.id);
        }}
        className={s.vessel}
        aria-pressed={muted}
        aria-label={`${c.name}, ${organ || "not grown yet"}. ${muted ? "Muted. " : ""}${format(def, gain)}. Side ${c.side.toUpperCase()}. Enter mutes, up and down set the level, left and right the side, O solos.`}
        data-tip={`${c.name}${organ ? ` is ${organ}` : ""}. Click to mute, drag up or down for level (${format(def, gain)}), drag across to side ${other.toUpperCase()} (ends the take).`}
        onPointerEnter={() => (stage.focus = c.id)}
        onPointerLeave={() => (stage.focus = "")}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) stage.focus = c.id;
        }}
        onBlur={() => (stage.focus = "")}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, gain, moved: "" };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (!d.moved && Math.hypot(dx, dy) > 6) d.moved = Math.abs(dy) >= Math.abs(dx) ? "level" : "side";
          if (d.moved === "level") setGain(d.gain - dy / 5);
          if (d.moved === "side") e.currentTarget.style.transform = `translateX(${dx}px)`;
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          e.currentTarget.style.transform = "";
          if (!d) return;
          if (!d.moved) return mute(c.id, c.name);
          const width = e.currentTarget.closest(`.${s.room}`)?.clientWidth ?? 800;
          const dx = (e.clientX - d.x) * (c.side === "a" ? 1 : -1);
          if (d.moved === "side" && dx > width * 0.4) void board.setSide(c.id, other);
        }}
        onPointerCancel={(e) => {
          drag.current = null;
          e.currentTarget.style.transform = "";
        }}
        onClick={(e) => {
          // the keyboard's way in; the pointer is handled above
          if (e.detail === 0) mute(c.id, c.name);
        }}
        onDoubleClick={() => setGain(board.rest(c.id, "gain"))}
        onKeyDown={(e) => {
          const key = e.key;
          if (key === "ArrowUp" || key === "ArrowDown") setGain(gain + (key === "ArrowUp" ? 1.5 : -1.5));
          else if ((key === "ArrowRight" && c.side === "a") || (key === "ArrowLeft" && c.side === "b")) void board.setSide(c.id, other);
          else if (key.toLowerCase() === "o") board.toggle(c.id, "solo");
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <BodyCanvas body={(heard?.body as unknown as BodyData) ?? null} size={40} theme="dark" muted={muted} missing={c.missing} />
        <span className={s.vesselLevel} aria-hidden="true" />
      </button>
      <span className={s.podName}>
        <span aria-hidden="true" className={s.podNum}>
          {index + 1}
        </span>
        {c.name}
        {solo ? " · solo" : ""}
        {c.missing ? " · file missing" : ""}
      </span>
      {asking ? (
        <button type="button" className={s.podConfirm} autoFocus onBlur={() => setAsking(false)} onClick={() => void board.removeChannel(c.id)}>
          Off the stage?
        </button>
      ) : (
        <>
          <span className={s.podFolder}><ShowInFolder path={c.path} /></span>
          <IconButton className={s.podRemove} icon="x" size="sm" variant="ghost" label={`Take ${c.name} off the stage (ends the take)`} onClick={() => setAsking(true)} />
        </>
      )}
    </li>
  );
}

/** With three songs or more, a pod is a whole stream, in the mixer's colour and name: click to stop or start it. */
function StreamPod({ stream, stems, index }: { stream: Stream; stems: Channel[]; index: number }) {
  const stopped = useStopped(stream.id);
  const art = useArt(stems);
  return (
    <li className={s.pod} data-muted={stopped || undefined} data-cover={art ? "" : undefined} style={{ "--organ": stream.color, "--level": stream.fader, "--cover": art } as React.CSSProperties}>
      <button
        type="button"
        ref={(el) => {
          // the body's threads run from every stem to its stream
          for (const c of stems) {
            if (el) stage.pods.set(c.id, el);
            else stage.pods.delete(c.id);
            stage.colors.set(c.id, stream.color);
          }
        }}
        className={s.vessel}
        aria-pressed={stopped}
        aria-label={`${stream.name}. ${stopped ? "Stopped" : "Playing"}. Enter ${stopped ? "starts" : "stops"} it.`}
        data-tip={`${stream.name}: ${stems.map((c) => c.name).join(", ")}. Click to ${stopped ? "start" : "stop"} it; its faders are in the Mixer.`}
        onClick={() => mix.playStream(stream.id, stopped)}
      >
        <span className={s.vesselLevel} aria-hidden="true" />
      </button>
      <span className={s.podName}>
        <span aria-hidden="true" className={s.podNum}>
          {index + 1}
        </span>
        {stream.name}
      </span>
    </li>
  );
}

export function Pods({ genome, heard }: { genome: Genome | null; heard: ReadonlyMap<string, Heard> }) {
  const channels = useJam((j) => j.channels);
  const streams = useMix((m) => m.streams);
  useMembers();
  if (streams.length > 2) {
    const half = Math.ceil(streams.length / 2);
    return (
      <>
        {[streams.slice(0, half), streams.slice(half)].map((list, side) => (
          <ul key={side} className={s.pods} data-side={side ? "b" : "a"} data-many="" aria-label={side ? "Streams, right" : "Streams, left"}>
            {list.map((x, i) => (
              <StreamPod key={x.id} stream={x} stems={channels.filter((c) => streamOf(c) === x.id)} index={side * half + i} />
            ))}
          </ul>
        ))}
      </>
    );
  }
  return (
    <>
      {(["a", "b"] as const).map((side) => (
        <Side key={side} side={side} channels={channels} genome={genome} heard={heard} />
      ))}
    </>
  );
}

/** One side of the crossfader: its song's cover and name, and its stems in front of the cover. */
function Side({ side, channels, genome, heard }: { side: "a" | "b"; channels: Channel[]; genome: Genome | null; heard: ReadonlyMap<string, Heard> }) {
  const art = useArt(channels.filter((c) => c.side === side));
  return (
    <ul className={s.pods} data-side={side} data-cover={art ? "" : undefined} style={{ "--cover": art } as React.CSSProperties} aria-label={`Side ${side.toUpperCase()}`}>
      <li className={s.sideName} aria-hidden="true">
        {side.toUpperCase()}
      </li>
      {art && <li className={s.sleeve} aria-hidden="true" />}
      {songOfSide(channels, side) && (
        <li className={s.songName} data-tip={songOfSide(channels, side)}>
          {songOfSide(channels, side)}
        </li>
      )}
      {channels.map((c, i) => (c.side === side ? <Pod key={c.id} c={c} index={i} genome={genome} heard={heard.get(c.path)} /> : null))}
    </ul>
  );
}
