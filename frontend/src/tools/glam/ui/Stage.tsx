/**
 * The Stage (SPEC §7.2, §7.3): the photo in its look, edge to edge. Face chips (with more than one face), Hold to
 * compare and Tweak float over it, and the Amount slider sits at the bottom. While faces are being found the photo
 * shows at once with the non-face layers live and a shimmer.
 */
import { useCallback, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Banner, Button, Icon, Slider, Spinner, useClickIn } from "@/components";
import { moodsOn } from "@/glam/track/moods";
import type { Face, FacePick, GlamLook, Mood } from "@/glam/types";
import { useElementSize } from "@/lib/useElementSize";
import { EditCanvas } from "@/viz/edit/EditCanvas";
import { effectiveOf } from "../doc";
import { closePhoto, openPhoto } from "../media";
import { fitSize, photoSize, useGlamInputs } from "../previewInputs";
import { useGlam } from "../store";
import { MOOD_LABELS } from "../tweakDefs";
import { InstallModelsBanner } from "./InstallModelsBanner";
import styles from "./glam.module.css";

export const TWEAK_ID = "glam-tweak";
const MAX_LONG = 1600;
const NO_PICK: FacePick = { mode: "all", ids: [] };

/** The pick after a number chip is pressed: faces join or leave the set; an empty set means everyone. */
export function togglePick(pick: FacePick, id: number): FacePick {
  const cur = pick.mode === "picked" ? pick.ids : [];
  const ids = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].sort((a, b) => a - b);
  return ids.length === 0 ? { mode: "all", ids: [] } : { mode: "picked", ids };
}

/**
 * The moods a look's reactions wait for when no face shows any of them (so the reactions draw nothing), else [].
 * A look made only of reactions would otherwise leave the photo unchanged with no word why.
 */
export function idleMoods(look: GlamLook | null | undefined, faces: readonly Face[]): Mood[] {
  const wants = [...new Set((look?.reactions ?? []).map((r) => r.when))];
  if (wants.length === 0 || faces.length === 0) return [];
  const on = faces.map((f) => moodsOn(f));
  return wants.some((m) => on.some((set) => set.has(m))) ? [] : wants;
}

function FaceChips({ count }: { count: number }) {
  const pick = useGlam((s) => s.docs[s.selected]?.pick ?? NO_PICK);
  const setPick = useGlam((s) => s.setPick);
  return (
    <div className={styles.topLeft} role="group" aria-label="Which faces get the look">
      <button type="button" className={`${styles.chip} ${pick.mode === "all" ? styles.chipOn : ""}`} aria-pressed={pick.mode === "all"} data-tip="Every face gets the look" onClick={() => setPick({ mode: "all", ids: [] })}>
        Everyone
      </button>
      <button type="button" className={`${styles.chip} ${pick.mode === "largest" ? styles.chipOn : ""}`} aria-pressed={pick.mode === "largest"} data-tip="Only the biggest face gets the look" onClick={() => setPick({ mode: "largest", ids: [] })}>
        Largest
      </button>
      {Array.from({ length: count }, (_, i) => {
        const on = pick.mode === "picked" && pick.ids.includes(i);
        return (
          <button key={i} type="button" className={`${styles.chip} ${on ? styles.chipOn : ""}`} aria-pressed={on} aria-label={`Face ${i + 1}`} data-tip={`Face ${i + 1} (largest first). Pick several to give them the look.`} onClick={() => setPick(togglePick(pick, i))}>
            {i + 1}
          </button>
        );
      })}
    </div>
  );
}

export function Stage() {
  const path = useGlam((s) => s.selected);
  const media = useGlam((s) => s.media[path]);
  const lookId = useGlam((s) => {
    const d = s.docs[path];
    return d ? (d.stack[d.stack.length - 1]?.id ?? "") : "";
  });
  const edited = useGlam((s) => !!s.docs[path]?.edited);
  const amount = useGlam((s) => s.docs[path]?.amount ?? 1);
  const hasLook = useGlam((s) => (s.docs[path]?.stack.length ?? 0) > 0);
  const compare = useGlam((s) => s.compare);
  const setCompare = useGlam((s) => s.setCompare);
  const setAmount = useGlam((s) => s.setAmount);
  const { open } = useClickIn();
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const area = useElementSize(box);
  const source = photoSize(media);
  const size = useMemo(() => fitSize(source, { width: Math.max(2, area.width), height: Math.max(2, area.height) }, MAX_LONG), [source.width, source.height, area.width, area.height]); // eslint-disable-line react-hooks/exhaustive-deps
  const graded = useGlamInputs(path, size, true);
  const original = useGlamInputs(path, size, false);
  const faceCount = media?.faces?.faces.length ?? 0;
  const noFace = !!media && media.phase === "ready" && !media.needsModels && faceCount === 0;
  const finding = media?.phase === "finding";
  const onCanvas = useCallback(() => undefined, []);
  const look = useGlam((s) => (s.docs[path] ? effectiveOf(s.docs[path])?.look : undefined));
  const idle = useMemo(() => idleMoods(look, media?.faces?.faces ?? []), [look, media?.faces]);

  const cssW = area.width > 0 ? size.width * Math.min(1, area.width / size.width, area.height / size.height) : size.width;
  const cssH = (cssW * size.height) / size.width;

  const hold = {
    onPointerDown: (e: PointerEvent) => {
      e.preventDefault();
      setCompare(true);
    },
    onPointerUp: () => setCompare(false),
    onPointerLeave: () => setCompare(false),
    onPointerCancel: () => setCompare(false),
    onBlur: () => setCompare(false),
    onKeyDown: (e: KeyboardEvent) => {
      if ((e.key === " " || e.key === "Enter") && !e.repeat) {
        e.preventDefault();
        setCompare(true);
      }
    },
    onKeyUp: (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") setCompare(false);
    },
  };

  const retry = () => {
    closePhoto(path);
    useGlam.getState().dropMedia(path);
    void openPhoto(path);
  };

  return (
    <div className={styles.stageWrap}>
      <div className={styles.stageArea} ref={setBox}>
        <div className={styles.frame} style={{ width: cssW, height: cssH }} data-testid="glam-frame">
          {graded && <EditCanvas inputs={graded} width={size.width} height={size.height} timeMs={0} playing={false} quality="full" onCanvas={onCanvas} />}
          {compare && original && (
            <div className={styles.before} aria-hidden>
              <EditCanvas inputs={original} width={size.width} height={size.height} timeMs={0} playing={false} quality="full" />
            </div>
          )}
          {compare && <span className={styles.beforeTag}>Original</span>}
          {!compare && <div className={styles.veil} key={`${lookId}|${edited ? "e" : ""}`} aria-hidden />}
          {finding && <div className={styles.shimmer} aria-hidden />}
          {!graded && !media?.error && (
            <div className={styles.preparing} role="status">
              <Spinner /> Opening…
            </div>
          )}
        </div>
      </div>

      {media?.phase === "error" && (
        <div className={styles.stageNote}>
          <Banner tone="danger" title="This photo couldn't be opened" action={<Button size="sm" variant="secondary" onClick={retry}>Try again</Button>}>
            {media.error}
            {media.errorHint ? ` ${media.errorHint}` : ""}
          </Banner>
        </div>
      )}
      {media?.needsModels && (
        <div className={styles.stageNote}>
          <InstallModelsBanner onInstalled={retry} />
        </div>
      )}

      {faceCount > 1 ? (
        <FaceChips count={faceCount} />
      ) : (
        <div className={styles.topLeft}>
          {finding && (
            <span className={`${styles.chip} ${styles.chipBusy}`} role="status">
              <Spinner size={12} /> Finding faces… {Math.round((media?.progress ?? 0) * 100)}%
            </span>
          )}
          {noFace && (
            <span className={`${styles.chip} ${styles.chipNote}`} data-tip="Faces must be at least 48 px wide and mostly facing the camera. Colour, sparkles and frames still apply.">
              <Icon name="scan-face" size={14} /> No face found — face layers are off
            </span>
          )}
        </div>
      )}
      {idle.length > 0 && !finding && (
        <div className={styles.topLeft} style={faceCount > 1 ? { top: 44 } : undefined}>
          <button
            type="button"
            className={`${styles.chip} ${styles.chipNote}`}
            data-tip="Its stickers show only on a face with that mood. Open Tweak → Moods to switch a mood on by hand."
            onClick={() => open(TWEAK_ID)}
          >
            <Icon name="smile" size={14} /> Waits for {idle.map((m) => MOOD_LABELS[m].toLowerCase()).join(" or ")} — set it in Tweak
          </button>
        </div>
      )}
      {faceCount > 1 && finding && (
        <div className={styles.topLeft} style={{ top: 44 }}>
          <span className={`${styles.chip} ${styles.chipBusy}`} role="status">
            <Spinner size={12} /> Finding faces…
          </span>
        </div>
      )}

      <div className={styles.topRight}>
        <button type="button" className={`${styles.bigBtn} ${compare ? styles.bigBtnOn : ""}`} aria-pressed={compare} data-tip="Hold to see the original (or hold \)" {...hold}>
          <Icon name="eye" size={14} /> Hold to compare
        </button>
        <button type="button" className={styles.bigBtn} data-tip="Change every part of this look (T)" onClick={() => open(TWEAK_ID)}>
          <Icon name="sliders-horizontal" size={14} /> Tweak
        </button>
      </div>

      <div className={styles.amount}>
        <span>Amount</span>
        <Slider value={Math.round(amount * 100)} min={0} max={150} step={1} onChange={(v) => setAmount(v / 100)} aria-label="Amount" data-tip="How strong the look is, from none to 150 %" format={(v) => `${Math.round(v)} %`} disabled={!hasLook} />
      </div>
    </div>
  );
}
