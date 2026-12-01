/**
 * The story of the shoot, above the stage: where the loupe is (setup, picture,
 * what's picked there), how the edit is going, and a timeline of every
 * picture, setup by setup, coloured by decision. Hovering the timeline shows
 * that picture; clicking goes there.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, IconButton } from "@/components";
import { useThumbState } from "@/lib/thumbs";
import { useElementSize } from "@/lib/useElementSize";
import { NOT_THIS, PICKED, REJECTED, SUGGESTED, baseName, pictureAtX, storyOf, storyText, timelineSegments, xOfPicture, type Doc, type Segment } from "./logic";
import { groupName, liveRank, rankOf, setupGroups, setupRankOf } from "./rank";
import { usePicks } from "./store";
import styles from "./Picks.module.css";

const TL_H = 26;

function cssVar(el: Element, name: string, fallback: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback;
}

function drawTimeline(canvas: HTMLCanvasElement, doc: Doc, segs: readonly Segment[], cursor: number, width: number): void {
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(TL_H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, TL_H);
  const c = {
    base: cssVar(canvas, "--fg", "#fff"),
    decided: cssVar(canvas, "--fg-subtle", "#777"),
    rejected: cssVar(canvas, "--danger", "#c33"),
    picked: cssVar(canvas, "--ok", "#3c3"),
    suggested: cssVar(canvas, "--accent", "#36f"),
    cursor: cssVar(canvas, "--fg", "#fff"),
  };
  const top = 6;
  const h = TL_H - top;
  const curSetup = doc.items[cursor]?.setup ?? -1;
  for (const s of segs) {
    ctx.fillStyle = c.base;
    ctx.globalAlpha = 0.14;
    ctx.fillRect(s.x, top, s.w, h);
    ctx.globalAlpha = 1;
    if (s.row.id === curSetup && s.row.id >= 0) {
      // The setup the loupe is in.
      ctx.fillStyle = c.suggested;
      ctx.globalAlpha = 0.22;
      ctx.fillRect(s.x, top, s.w, h);
      ctx.globalAlpha = 1;
    }
    const n = s.row.items.length;
    const colW = s.w / n;
    // Decided pictures fill the bottom; picks stand full height on top.
    s.row.items.forEach((i, k) => {
      const st = doc.items[i]?.state;
      const x = s.x + k * colW;
      if (st === REJECTED || st === NOT_THIS) {
        ctx.fillStyle = st === REJECTED ? c.rejected : c.decided;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(x, top + h - 5, Math.max(colW, 0.6), 5);
        ctx.globalAlpha = 1;
      } else if (st === SUGGESTED) {
        ctx.fillStyle = c.suggested;
        ctx.fillRect(x, top + h / 2, Math.max(colW, 1.5), h / 2);
      }
    });
    s.row.items.forEach((i, k) => {
      if (doc.items[i]?.state !== PICKED) return;
      const w = Math.max(colW, 2);
      ctx.fillStyle = c.picked;
      ctx.fillRect(Math.min(s.x + s.w - w, s.x + k * colW), top, w, h);
    });
  }
  const cx = xOfPicture(segs, cursor);
  if (cx >= 0) {
    ctx.fillStyle = c.cursor;
    ctx.fillRect(Math.round(cx) - 1, top - 1, 2, h + 2);
    ctx.beginPath();
    ctx.moveTo(cx - 4, 0);
    ctx.lineTo(cx + 4, 0);
    ctx.lineTo(cx, 5);
    ctx.closePath();
    ctx.fill();
  }
}

function HoverPreview({ doc, index, x, width }: { doc: Doc; index: number; x: number; width: number }) {
  const it = doc.items[index];
  const thumb = useThumbState(it?.path ?? "", 256, !!it);
  if (!it) return null;
  const row = doc.setups.find((s) => s.id === it.setup);
  const W = 168;
  const left = Math.max(0, Math.min(width - W, x - W / 2));
  return (
    <div className={styles.tlPreview} style={{ left, width: W }} aria-hidden>
      <div className={styles.tlPreviewImg}>{thumb.status === "ok" ? <img src={thumb.src} alt="" /> : null}</div>
      <div className={styles.tlPreviewName}>
        {it.camera || baseName(it.path)}
        {row ? ` · ${row.name || `Setup ${row.id + 1}`}` : ""}
      </div>
    </div>
  );
}

export function Timeline() {
  const doc = usePicks((s) => s.doc);
  const cursor = usePicks((s) => s.cursor);
  const mode = usePicks((s) => s.mode);
  const [wrap, setWrap] = useState<HTMLDivElement | null>(null);
  const { width } = useElementSize(wrap);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ i: number; x: number } | null>(null);
  const segs = useMemo(() => (doc && width > 0 ? timelineSegments(doc, width) : []), [doc, width]);

  useEffect(() => {
    if (canvas.current && doc && width > 0) drawTimeline(canvas.current, doc, segs, cursor, width);
  }, [doc, segs, cursor, width]);

  if (!doc) return null;
  const localX = (e: { clientX: number; currentTarget: Element }) => e.clientX - e.currentTarget.getBoundingClientRect().left;
  return (
    <div className={styles.tlWrap} ref={setWrap}>
      <canvas
        ref={canvas}
        className={styles.timeline}
        style={{ width: "100%", height: TL_H }}
        role="img"
        aria-label={`The whole shoot: ${doc.items.length} pictures in ${segs.length} ${segs.length === 1 ? "setup" : "setups"}. Click to go to a picture.`}
        data-testid="timeline"
        data-tip-off=""
        onPointerMove={(e) => {
          const x = localX(e);
          setHover({ i: pictureAtX(segs, x), x });
        }}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          if (mode === "narrow" || mode === "rank") return;
          const i = pictureAtX(segs, localX(e));
          if (i < 0) return;
          usePicks.setState({ cursor: i, mode: mode === "compare" ? "loupe" : mode, noting: false });
        }}
      />
      {hover && hover.i >= 0 && <HoverPreview doc={doc} index={hover.i} x={hover.x} width={width} />}
    </div>
  );
}

/** Where the picture stands in the ranking: " · ranked #4 of 125 · #2 in Setup 3" ("" when it isn't ranked). */
function rankLine(doc: Doc | null, i: number): string {
  const r = liveRank(doc?.rank);
  if (!doc || !r) return "";
  const n = (x: number) => x.toLocaleString("en-US");
  const overall = rankOf(r, i);
  const own = setupRankOf(r, i);
  const grouped = r.groups.length > 1;
  const inSetup = own && own.rank > 0 ? (grouped ? `#${n(own.rank)} in ${groupName(doc, r, own.setup)}` : "") : "";
  if (overall > 0) return ` · ranked #${n(overall)} of ${n(r.ranked.length)}${grouped ? " across setups" : ""}${inSetup ? ` · ${inSetup}` : ""}`;
  if (own && own.rank > 0)
    return grouped ? ` · ranked #${n(own.rank)} of ${n(r.inGroup[own.setup]?.length ?? 0)} in ${groupName(doc, r, own.setup)}` : ` · ranked #${n(own.rank)} of ${n(r.inGroup[own.setup]?.length ?? 0)}`;
  return "";
}

/** The one-line story and the timeline. */
export function StoryBar() {
  const doc = usePicks((s) => s.doc);
  const cursor = usePicks((s) => s.cursor);
  const text = useMemo(() => (doc ? storyText(storyOf(doc, cursor)) : null), [doc, cursor]);
  const rankText = usePicks((s) => rankLine(s.doc, s.cursor));
  const ranking = usePicks((s) => s.mode === "rank");
  const progress = usePicks((s) => s.rankSetups);
  const rankedSetups = usePicks((s) => liveRank(s.doc?.rank)?.groups.length ?? 0);
  const groups = useMemo(() => (doc ? setupGroups({ items: doc.items, setups: doc.setups }) : []), [doc]);
  if (!doc || !text) return null;
  // The setup the loupe is in, as an index into the ranking's setups.
  const here = groups.findIndex((g) => g.includes(cursor));
  const groupedRank = Math.max(groups.length, rankedSetups) > 1;
  const isDone = progress.find((x) => x.setup === here)?.done ?? false;
  return (
    <div className={styles.story} data-testid="story">
      <div className={styles.storyLine}>
        <span className={styles.storyHere}>
          {text.here}
          {rankText && !ranking && <span data-testid="story-rank">{rankText}</span>}
        </span>
        <span className={styles.storyOverall}>{text.overall}</span>
        {groupedRank && here >= 0 && (
          <span className={styles.storyRank}>
            {isDone && (
              <span data-testid="story-ranked" data-tip="This setup is ranked" aria-label="Ranked">
                <Icon name="check" size={14} />
              </span>
            )}
            <IconButton
              icon="list-ordered"
              size="sm"
              label="Rank this setup"
              tooltipSide="bottom"
              disabled={isDone && ranking}
              data-tip="Rank this setup: put its pictures in order"
              onClick={() => usePicks.getState().rankSetup(here)}
            />
          </span>
        )}
      </div>
      <Timeline />
    </div>
  );
}
