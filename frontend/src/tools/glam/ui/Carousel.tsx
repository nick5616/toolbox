/**
 * The look carousel (SPEC §7.2): live thumbnails of the user's own photo in each look of the rail's choice, only
 * for the cards on screen. Click wears a look, the heart favourites it, "+" stacks it. The selected card is raised.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components";
import type { FaceData, FacePick, GlamLook } from "@/glam/types";
import { toggleFavourite, deleteMine } from "../actions";
import { topLook } from "../doc";
import { buildInputs, compileFor } from "../previewInputs";
import { emptyListText, hasFaceLayers, looksFor, railItem } from "../railItems";
import { useGlam } from "../store";
import { THUMB_WIDTH, useLookThumb } from "../thumbs";
import styles from "./glam.module.css";

/** A short fingerprint of a look's content (thumbnail cache keys). */
const revs = new WeakMap<GlamLook, string>();
export function lookRev(l: GlamLook): string {
  let r = revs.get(l);
  if (r === undefined) {
    const j = JSON.stringify(l);
    let h = 5381;
    for (let i = 0; i < j.length; i++) h = (Math.imul(h, 33) + j.charCodeAt(i)) | 0;
    r = `${l.id}:${(h >>> 0).toString(36)}`;
    revs.set(l, r);
  }
  return r;
}

/** True while the element is inside the scroll container's view (both ways, so off-screen requests are dropped). */
function useVisible<T extends Element>(root: Element | null): [(el: T | null) => void, boolean] {
  const [el, setEl] = useState<T | null>(null);
  const [vis, setVis] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => setVis(es.some((e) => e.isIntersecting)), { root, rootMargin: "0px 120px 0px 120px" });
    io.observe(el);
    return () => io.disconnect();
  }, [el, root]);
  return [setEl, vis];
}

export interface ThumbContext {
  path: string;
  url: string;
  partsUrl: string;
  faces: FaceData | null;
  facesVersion: number;
  date: string;
  seed: number;
  pick: FacePick;
  w: number;
  h: number;
  /** Where the largest face is (0..1), so the card's crop keeps it in view. */
  focus: [number, number];
}

interface CardProps {
  look: GlamLook;
  index: number;
  selected: boolean;
  favourite: boolean;
  ctx: ThumbContext;
  noFace: boolean;
  scrollRoot: Element | null;
  mine: boolean;
}

const LookCard = memo(function LookCard({ look, index, selected, favourite, ctx, noFace, scrollRoot, mine }: CardProps) {
  const [setRef, visible] = useVisible<HTMLDivElement>(scrollRoot);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const rev = lookRev(look);
  const pickKey = `${ctx.pick.mode}:${ctx.pick.ids.join(",")}`;
  const width = THUMB_WIDTH;
  const height = ctx.w > 0 && ctx.h > 0 ? Math.max(2, Math.round(((width * ctx.h) / ctx.w) / 2) * 2) : Math.round((width * 9) / 16);
  const req = useMemo(
    () =>
      ctx.url
        ? {
            key: `${ctx.path}|${ctx.url}|${ctx.facesVersion}|${pickKey}|${ctx.seed}|${rev}`,
            width,
            height,
            build: () => {
              const c = compileFor(look, 1, ctx.faces, { seed: ctx.seed, pick: ctx.pick, date: ctx.date, hasParts: !!ctx.faces && !!ctx.partsUrl });
              return buildInputs({ path: ctx.path, url: ctx.url, partsUrl: ctx.faces ? ctx.partsUrl : "", posts: c.posts, size: { width, height } });
            },
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ctx.path, ctx.url, ctx.facesVersion, pickKey, ctx.seed, rev, height],
  );
  const { url, pending } = useLookThumb(req, visible);

  useEffect(() => {
    if (selected && typeof cardRef.current?.scrollIntoView === "function") cardRef.current.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [selected]);

  const name = look.name;
  return (
    <div
      ref={(el) => {
        cardRef.current = el;
        setRef(el);
      }}
      className={`${styles.card} ${selected ? styles.cardOn : ""}`}
      style={{ ["--i" as string]: Math.min(index, 14) }}
      role="option"
      aria-selected={selected}
      data-look-id={look.id}
    >
      <button type="button" className={styles.cardMain} onClick={() => useGlam.getState().chooseLook(look)} aria-label={noFace ? `${name} (no face)` : name} data-tip={look.blurb ? `${name}: ${look.blurb}` : name}>
        <span className={styles.thumb}>
          {url ? <img src={url} alt="" draggable={false} style={{ objectPosition: `${Math.round(ctx.focus[0] * 100)}% ${Math.round(ctx.focus[1] * 100)}%` }} /> : pending ? <span className={styles.thumbWait} aria-hidden /> : null}
          {noFace && <span className={styles.noFace} data-testid="no-face" data-tip="This photo has no face, so this look's face layers are off" aria-hidden />}
        </span>
        <span className={styles.cardName}>{name}</span>
      </button>
      <span className={`${styles.cardActs} ${favourite ? styles.cardActsOn : ""}`}>
        <button type="button" className={`${styles.cardAct} ${favourite ? styles.cardActFav : ""}`} aria-pressed={favourite} aria-label={favourite ? `Remove ${name} from favourites` : `Favourite ${name}`} data-tip={favourite ? "Remove from favourites" : "Favourite"} onClick={() => void toggleFavourite(look)}>
          <Icon name="heart" size={12} />
        </button>
        <button type="button" className={styles.cardAct} aria-label={`Stack ${name}`} data-tip="Stack this look on top of the others" onClick={() => useGlam.getState().stackLook(look)}>
          <Icon name="plus" size={12} />
        </button>
        {mine && (
          <button type="button" className={styles.cardAct} aria-label={`Delete ${name}`} data-tip="Delete this saved look" onClick={() => void deleteMine(look.id)}>
            <Icon name="trash-2" size={12} />
          </button>
        )}
      </span>
    </div>
  );
});

/** The ThumbContext of the selected photo (null while it has no picture yet). */
export function useThumbContext(path: string): ThumbContext | null {
  const m = useGlam((s) => s.media[path]);
  const doc = useGlam((s) => s.docs[path]);
  return useMemo(() => {
    if (!doc) return null;
    const box = m?.faces?.faces[0]?.box;
    return {
      path,
      url: m?.thumbUrl ?? "",
      partsUrl: m?.partsUrl ?? "",
      faces: m?.faces ?? null,
      facesVersion: m?.facesVersion ?? 0,
      date: m?.date ?? "",
      seed: doc.seed,
      pick: doc.pick,
      w: m?.w ?? 0,
      h: m?.h ?? 0,
      focus: box ? [Math.min(1, Math.max(0, box[0] + box[2] / 2)), Math.min(1, Math.max(0, box[1] + box[3] / 2))] : [0.5, 0.35],
    };
  }, [path, m, doc]);
}

export function Carousel() {
  const rail = useGlam((s) => s.rail);
  const favourites = useGlam((s) => s.favourites);
  const recent = useGlam((s) => s.recent);
  const mine = useGlam((s) => s.mine);
  const mixed = useGlam((s) => s.mixed);
  const selected = useGlam((s) => s.selected);
  const doc = useGlam((s) => s.docs[selected]);
  const noFaces = useGlam((s) => {
    const m = s.media[selected];
    return !!m && m.phase === "ready" && !m.needsModels && (m.faces?.faces.length ?? 0) === 0;
  });
  const ctx = useThumbContext(selected);
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);

  const looks = useMemo(() => looksFor(rail, { favourites, recent, mine, mixed }), [rail, favourites, recent, mine, mixed]);
  const current = doc ? topLook(doc) : null;
  const favSet = useMemo(() => new Set(favourites), [favourites]);
  const mineIds = useMemo(() => new Set(mine.map((m) => m.id)), [mine]);

  const nudge = useCallback(
    (dir: -1 | 1) => {
      if (scroll) scroll.scrollBy?.({ left: dir * scroll.clientWidth * 0.8, behavior: "smooth" });
    },
    [scroll],
  );

  return (
    <div className={styles.carousel}>
      <button type="button" className={styles.arrow} aria-label="Scroll looks left" onClick={() => nudge(-1)} data-tip="Scroll the looks">
        <Icon name="chevron-left" size={18} />
      </button>
      <div className={styles.scroll} ref={setScroll} role="listbox" aria-label={`${railItem(rail).label} looks`} key={rail}>
        {looks.length === 0 ? (
          <p className={styles.emptyList}>{emptyListText(rail)}</p>
        ) : (
          looks.map((l, i) =>
            ctx ? (
              <LookCard
                key={l.id}
                look={l}
                index={i}
                selected={current?.id === l.id}
                favourite={favSet.has(l.id)}
                ctx={ctx}
                noFace={noFaces && hasFaceLayers(l)}
                scrollRoot={scroll}
                mine={mineIds.has(l.id)}
              />
            ) : null,
          )
        )}
      </div>
      <button type="button" className={styles.arrow} aria-label="Scroll looks right" onClick={() => nudge(1)} data-tip="Scroll the looks">
        <Icon name="chevron-right" size={18} />
      </button>
    </div>
  );
}
