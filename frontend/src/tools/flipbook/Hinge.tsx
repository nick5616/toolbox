/**
 * The hinge between the screens (SPEC §3.2): transport, the frame counter
 * (click it to type a number), hold, speed, loop, toggles for onion skin, the
 * Sound drawer and Shoot, the layout switch and the Camera on / Mic on badge.
 * Vertical in Side by side, a bar otherwise. When it runs out of room the
 * secondary controls go into "More…" (bars never wrap).
 */
import { useEffect, useRef, useState } from "react";
import { useDeviceLive } from "./shoot/liveStore";
import { SPEED_STEPS } from "@/flipbook/types";
import { cx } from "@/components/cx";
import { useElementSize } from "@/lib/useElementSize";
import { goTo, nudgeHold, setFps, setLoop, setView } from "./actions";
import { useFlipbook } from "./store";
import { Badge, Button, Menu, type MenuItemDef } from "./ui";
import styles from "./hinge.module.css";

export interface HingeProps {
  vertical: boolean;
  /** The layout in effect (the Stage window counts as "popout"). */
  layout: "side" | "stacked" | "desk" | "popout";
  onLayout(l: "side" | "stacked" | "desk" | "popout"): void;
  compact?: boolean;
}

/** The frame counter: a button that becomes a number field. */
export function FrameCounter() {
  const frame = useFlipbook((s) => s.frameIndex);
  const total = useFlipbook((s) => s.doc?.frames.length ?? 0);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editing]);
  if (editing) {
    const commit = () => {
      const n = Number.parseInt(text, 10);
      if (Number.isFinite(n)) goTo(n - 1);
      setEditing(false);
    };
    return (
      <span className={styles.counter}>
        <input
          ref={input}
          className={styles.counterInput}
          inputMode="numeric"
          aria-label="Go to frame number"
          data-tip="Type a frame number, then press Enter"
          value={text}
          onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ""))}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commit();
            else if (e.key === "Escape") setEditing(false);
          }}
          onBlur={() => setEditing(false)}
        />
        <span className={styles.total}>/ {total}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      className={cx(styles.counter, styles.counterBtn)}
      data-tip="Frame number: click to type one"
      aria-label={`Frame ${frame + 1} of ${total}. Click to type a frame number`}
      onClick={() => {
        setText(String(frame + 1));
        setEditing(true);
      }}
    >
      <span className={styles.now}>{frame + 1}</span>
      <span className={styles.total}>/ {total}</span>
    </button>
  );
}

const LAYOUTS: {
  id: HingeProps["layout"];
  glyph: "layout-side" | "layout-stacked" | "layout-desk" | "layout-window";
  tip: string;
}[] = [
  { id: "side", glyph: "layout-side", tip: "Side by side" },
  { id: "stacked", glyph: "layout-stacked", tip: "Stacked" },
  {
    id: "desk",
    glyph: "layout-desk",
    tip: "Desk only (hold V to peek at the Stage)",
  },
  { id: "popout", glyph: "layout-window", tip: "Stage in a window" },
];

export function Hinge({ vertical, layout, onLayout, compact }: HingeProps) {
  const frame = useFlipbook((s) => s.frameIndex);
  const total = useFlipbook((s) => s.doc?.frames.length ?? 0);
  const playing = useFlipbook((s) => s.playing);
  const hold = useFlipbook((s) => s.doc?.frames[s.frameIndex]?.hold ?? 1);
  const fps = useFlipbook((s) => s.doc?.fps ?? 8);
  const loop = useFlipbook((s) => s.doc?.loop ?? true);
  const onionOn = useFlipbook((s) => s.onionOn);
  const soundOpen = useFlipbook((s) => s.soundOpen);
  const shootOpen = useFlipbook((s) => s.shootOpen);
  const camera = useDeviceLive((s) => s.camera);
  const mic = useDeviceLive((s) => s.mic);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(el);
  const collapsed = vertical
    ? size.height > 0 && size.height < 560
    : size.width > 0 && size.width < 860;
  const set = useFlipbook.getState().patch;

  const transport = (
    <div className={styles.group} role="group" aria-label="Transport">
      <Button
        icon="skip-back"
        tip="First frame"
        kbd="Home"
        onClick={() => goTo(0)}
      />
      <Button
        icon="step-back"
        tip="Previous frame"
        kbd="←"
        onClick={() => goTo(frame - 1)}
      />
      <Button
        icon={playing ? "square" : "play"}
        tip={playing ? "Stop" : "Play from this frame"}
        kbd="Space"
        variant="primary"
        pressed={playing}
        onClick={() => useFlipbook.getState().setPlaying(!playing)}
      />
      <Button
        icon="step-forward"
        tip="Next frame"
        kbd="→"
        onClick={() => goTo(frame + 1)}
      />
      <Button
        icon="skip-forward"
        tip="Last frame"
        kbd="End"
        onClick={() => goTo(total - 1)}
      />
    </div>
  );

  const holdGroup = (
    <div className={styles.group} role="group" aria-label="Hold">
      <Button
        icon="minus"
        tip="Hold this frame for one tick less"
        kbd="-"
        disabled={hold <= 1}
        reason="1 tick is the least"
        onClick={() => void nudgeHold(-1)}
      />
      <span
        className={styles.hold}
        data-tip="How many ticks this frame lasts"
        aria-label={`Hold ${hold} ticks`}
      >
        ×{hold}
      </span>
      <Button
        icon="plus"
        tip="Hold this frame for one tick more"
        kbd="+"
        disabled={hold >= 60}
        reason="60 ticks is the most"
        onClick={() => void nudgeHold(1)}
      />
    </div>
  );

  const speed = (
    <label className={styles.speed} data-tip="Speed: frames per second">
      <span className={styles.srOnly}>Speed in frames per second</span>
      <select
        value={fps}
        onChange={(e) => setFps(Number(e.target.value))}
        aria-label="Speed in frames per second"
      >
        {SPEED_STEPS.map((f) => (
          <option key={f} value={f}>
            {f} fps
          </option>
        ))}
      </select>
    </label>
  );

  const toggles = (
    <div className={styles.group} role="group" aria-label="Show and tools">
      <Button
        icon="repeat"
        tip="Loop"
        pressed={loop}
        onClick={() => setLoop(!loop)}
      />
      <Button
        glyph="onion"
        tip="Onion skin"
        kbd="O"
        pressed={onionOn}
        onClick={() => set({ onionOn: !onionOn })}
      />
      <Button
        glyph="note"
        tip="Sound drawer"
        kbd="M"
        pressed={soundOpen}
        onClick={() => set({ soundOpen: !soundOpen })}
      />
      <Button
        glyph="camera"
        tip="Shoot stop-motion"
        kbd="C"
        pressed={shootOpen}
        onClick={() => set({ shootOpen: !shootOpen })}
      />
    </div>
  );

  const layouts = (
    <div className={styles.group} role="group" aria-label="Layout">
      {LAYOUTS.map((l) => (
        <Button
          key={l.id}
          glyph={l.glyph}
          tip={l.tip}
          pressed={layout === l.id}
          onClick={() => onLayout(l.id)}
        />
      ))}
      <Button
        glyph="swap"
        tip="Swap the screens"
        kbd="W"
        onClick={() =>
          setView({ swapped: !useFlipbook.getState().view.swapped })
        }
      />
    </div>
  );

  const more: (MenuItemDef | "sep")[] = [
    {
      id: "loop",
      label: loop ? "Loop: on" : "Loop: off",
      icon: "repeat",
      onSelect: () => setLoop(!loop),
    },
    {
      id: "onion",
      label: onionOn ? "Onion skin: on" : "Onion skin: off",
      kbd: "O",
      onSelect: () => set({ onionOn: !onionOn }),
    },
    {
      id: "sound",
      label: soundOpen ? "Close the Sound drawer" : "Sound drawer",
      kbd: "M",
      icon: "music",
      onSelect: () => set({ soundOpen: !soundOpen }),
    },
    {
      id: "shoot",
      label: shootOpen ? "Leave Shoot mode" : "Shoot stop-motion",
      kbd: "C",
      icon: "camera",
      onSelect: () => set({ shootOpen: !shootOpen }),
    },
    {
      id: "holdp",
      label: `Hold longer (×${hold})`,
      icon: "plus",
      disabled: hold >= 60,
      reason: "60 ticks is the most",
      onSelect: () => void nudgeHold(1),
    },
    {
      id: "holdm",
      label: "Hold shorter",
      icon: "minus",
      disabled: hold <= 1,
      reason: "1 tick is the least",
      onSelect: () => void nudgeHold(-1),
    },
    "sep",
    ...SPEED_STEPS.map((f): MenuItemDef => ({
      id: `fps${f}`,
      label: `${f} fps${f === fps ? " (now)" : ""}`,
      onSelect: () => setFps(f),
    })),
    "sep",
    ...LAYOUTS.map((l): MenuItemDef => ({
      id: `l-${l.id}`,
      label: l.tip.split(" (")[0] ?? l.tip,
      onSelect: () => onLayout(l.id),
    })),
  ];

  return (
    <div
      ref={setEl}
      className={cx(
        styles.hinge,
        vertical && styles.vertical,
        compact && styles.compact,
      )}
      data-testid="hinge"
      data-collapsed={collapsed || undefined}
      role="toolbar"
      aria-label="Hinge: transport, speed and layout"
    >
      {transport}
      <FrameCounter />
      {collapsed ? (
        <Menu
          tip="More: hold, speed, loop, onion skin, sound, shoot and layout"
          label={vertical ? undefined : "More…"}
          items={more}
          align={vertical ? "start" : "end"}
        />
      ) : (
        <>
          {holdGroup}
          {speed}
          {toggles}
          {layouts}
        </>
      )}
      {camera ? (
        <Badge kind="live" tip="The camera is on">
          Camera on
        </Badge>
      ) : null}
      {mic ? (
        <Badge kind="live" tip="The microphone is on">
          Mic on
        </Badge>
      ) : null}
    </div>
  );
}
