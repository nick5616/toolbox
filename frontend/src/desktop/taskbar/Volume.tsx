/** How loud Toolbox is: 100 % in the middle, 200 % at the end. */
import { useEffect, useRef } from "react";
import { Icon } from "@/components";
import { MAX_VOLUME, setVolume, toggleMute, useVolume } from "@/lib/volume";
import { useRoving } from "./roving";
import styles from "./Taskbar.module.css";

export function Volume() {
  const { level, muted } = useVolume();
  const roving = useRoving("status:volume");
  const box = useRef<HTMLDivElement>(null);
  const percent = Math.round(level * 100);
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      setVolume(Math.round((useVolume.getState().level - Math.sign(e.deltaY) * 0.05) * 20) / 20);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const say = muted ? "Muted" : `${percent} %`;
  return (
    <div ref={box} className={styles.volume} data-testid="volume">
      <button type="button" className={styles.status} aria-pressed={muted} aria-label={muted ? "Unmute Toolbox" : "Mute Toolbox"} data-tip={muted ? "Unmute" : "Mute"} onClick={toggleMute} {...roving}>
        <Icon name={muted || !level ? "volume-x" : "volume-2"} size={16} />
      </button>
      <span className={styles.volumeTrack} data-over={!muted && level > 1} data-tip={`Volume ${say}. Double-click for 100 %`}>
        <input
          type="range"
          min={0}
          max={MAX_VOLUME}
          step={0.01}
          value={muted ? 0 : level}
          aria-label="Toolbox volume"
          aria-valuetext={say}
          onChange={(e) => {
            const v = Number(e.target.value);
            // the middle is easy to hit
            setVolume(Math.abs(v - 1) < 0.035 ? 1 : v);
          }}
          onDoubleClick={() => setVolume(1)}
        />
      </span>
      <span className={styles.volumeNow}>{say}</span>
    </div>
  );
}
