/**
 * The Stage (part `flipbook.stage`): Wave 0 placeholder. F4 replaces it with
 * the real screen: the compositor drawing the exact composite of the current
 * frame, playing with sound from `flipbook/playback.ts`. It must take no
 * props, read only `useFlipbook`, and load inks and photos itself when it is
 * a replica (`flipbookWorkspace.isReplica()`).
 */
import { useFlipbook } from "./store";
import "./ui/tokens.css";
import styles from "./FlipbookView.module.css";

export function StagePreview() {
  const frame = useFlipbook((s) => s.frameIndex);
  const total = useFlipbook((s) => s.doc?.frames.length ?? 0);
  const playing = useFlipbook((s) => s.playing);
  return (
    <div data-design="flipbook" className={styles.stage} role="img" aria-label={playing ? "Stage, playing" : `Stage, frame ${frame + 1}`}>
      <span className={styles.counter}>
        {frame + 1} / {total}
      </span>
    </div>
  );
}
