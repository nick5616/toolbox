/**
 * Lineup (docs/specs/picks-free.md §5): every picture as a card in your order,
 * best first. Filter chips, a size control, a virtualised grid, selection
 * (click, Ctrl, Shift), drag to move with an insertion caret, "Move to place".
 * The order, the selection and the filter live in the store; this file draws
 * them and turns pointer gestures into `moveItems` / `lineupSelect`.
 */
import { memo, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Button, EmptyState, Icon, MenuButton, SegmentedControl, TextField, type MenuItem } from "@/components";
import { useLazyThumb } from "@/lib/thumbs";
import { useElementSize } from "@/lib/useElementSize";
import { OneLineBar } from "@/workspace";
import { CardTools, LabelDots, LabelManager, MoveGhost, labelColor } from "./CardTools";
import { FAV, labelsOf } from "./labels";
import { PICKED, REJECTED, baseName, type Item } from "./logic";
import { hasOwnOrder } from "./order";
import { liveRank } from "./rank";
import { visibleRows } from "./Stage";
import { LINEUP_SIZES, usePicks, type LineupFilter } from "./store";
import { StateMark } from "./Thumb";
import { UpscalePicks } from "./Upscale";
import { useMoveDrag } from "./useMoveDrag";
import styles from "./Picks.module.css";

export const GAP = 8;
export const PAD = 12;
const SIZE_LABELS: Record<number, string> = { 120: "S", 180: "M", 260: "L", 360: "XL" };
const num = (n: number) => n.toLocaleString("en-US");

/** The grid's geometry for a stage width and card size. */
export function lineupGeometry(width: number, size: number, total: number): { cols: number; cell: number; rows: number } {
  const cell = size + GAP;
  const cols = Math.max(1, Math.floor((width - PAD * 2 + GAP) / cell));
  return { cols, cell, rows: Math.ceil(total / cols) };
}

/** The insertion slot (0..total) for a point `rx`, `ry` px inside the grid's origin. */
export function lineupSlot(rx: number, ry: number, size: number, cols: number, total: number): number | null {
  if (total <= 0) return null;
  const cell = size + GAP;
  const rows = Math.ceil(total / cols);
  const col = Math.min(cols - 1, Math.max(0, Math.floor(rx / cell)));
  const row = Math.min(rows - 1, Math.max(0, Math.floor(ry / cell)));
  const idx = row * cols + col;
  if (idx >= total) return total;
  return rx - col * cell > size / 2 ? idx + 1 : idx;
}

// ---- a card ----

interface CardProps {
  item: Item;
  /** The picture's index in the document. */
  i: number;
  /** 1-based place within the shown list. */
  place: number;
  size: number;
  x: number;
  y: number;
  focused: boolean;
  selected: boolean;
  dragging: boolean;
  /** Everything shown (what the inspector walks). */
  items: number[];
  /** The selection (the card tools act on it when this card is in it). */
  sel: number[];
  start: (item: number) => (e: PointerEvent<Element>) => void;
}

const LineupCard = memo(function LineupCard({ item, i, place, size, x, y, focused, selected, dragging, items, sel, start }: CardProps) {
  const [ref, src] = useLazyThumb<HTMLDivElement>(item.path, size * 2);
  const name = item.camera || baseName(item.path);
  return (
    <div
      ref={ref}
      className={styles.lineupCard}
      style={{ left: x, top: y, width: size, height: size }}
      role="option"
      aria-selected={selected}
      aria-label={`${place}. ${name}`}
      tabIndex={focused ? 0 : -1}
      data-testid="lineup-card"
      data-card=""
      data-item={i}
      data-place={place}
      data-focused={focused ? "" : undefined}
      data-selected={selected ? "" : undefined}
      data-dragging={dragging ? "" : undefined}
      data-state={item.state === REJECTED || item.state === PICKED ? item.state : undefined}
      data-tip={name}
      onPointerDown={start(i)}
      onClick={(e) => usePicks.getState().lineupSelect(i, e.shiftKey ? "range" : e.ctrlKey || e.metaKey ? "toggle" : "only")}
      onDoubleClick={() => usePicks.getState().openInspect(i, items)}
      onPointerEnter={() => usePicks.getState().setHover(i)}
      onPointerLeave={() => usePicks.getState().setHover(-1)}
    >
      {src ? <img className={styles.lineupImg} src={src} alt="" draggable={false} /> : null}
      <StateMark state={item.state} />
      <span className={styles.lineupPlace}>{place}</span>
      <span className={styles.lineupInfo}>
        <LabelDots item={i} />
        {item.stars > 0 && size >= 180 && (
          <span className={styles.stars} aria-label={`${item.stars} stars`}>
            {"★".repeat(item.stars)}
          </span>
        )}
      </span>
      <CardTools item={i} group={sel} list={items} />
    </div>
  );
});

// ---- the strip ----

const CHIP_WIDTH = (label: string) => 44 + label.length * 7;

function PlaceField({ items, total }: { items: number[]; total: number }) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const close = () => usePicks.getState().setLineupPlacing(false);
  const apply = () => {
    const place = Number.parseInt(value, 10);
    if (!Number.isFinite(place) || place < 1) return;
    const s = usePicks.getState();
    const t = s.actTarget();
    const target = t >= 0 ? t : s.lineupFocus >= 0 ? s.lineupFocus : (items[0] ?? -1);
    const group = s.lineupSel.includes(target) ? s.lineupSel : target >= 0 ? [target] : [];
    if (group.length > 0) s.moveToPlace(group, place, items);
    close();
  };
  return (
    <form
      className={styles.lineupPlaceForm}
      role="dialog"
      aria-label="Move to place"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      <span>Move to place</span>
      <TextField
        ref={ref}
        size="sm"
        aria-label="Place"
        inputMode="numeric"
        wrapperClassName={styles.lineupPlaceInput}
        value={value}
        placeholder="n"
        onChange={(e) => setValue(e.target.value.replace(/[^0-9]/g, ""))}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
      />
      <span>of {num(total)}</span>
      <Button size="sm" variant="secondary" type="submit" kbd="Enter" data-tip="Move the selected pictures to that place">
        Move
      </Button>
    </form>
  );
}

export function Lineup() {
  const doc = usePicks((s) => s.doc);
  const filter = usePicks((s) => s.lineupFilter);
  const size = usePicks((s) => s.lineupSize);
  const focusRaw = usePicks((s) => s.lineupFocus);
  const selArr = usePicks((s) => s.lineupSel);
  const placing = usePicks((s) => s.lineupPlacing);
  const [managing, setManaging] = useState(false);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const box = useElementSize(el);
  const [top, setTop] = useState(0);
  // lineupItems() is cached by the store per document and filter; read it outside a selector.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const items = useMemo(() => usePicks.getState().lineupItems(), [doc, filter]);
  const sel = useMemo(() => new Set(selArr), [selArr]);
  const width = box.width || 800;
  const height = box.height || 500;
  const { cols, cell, rows } = lineupGeometry(width, size, items.length);
  const focus = focusRaw >= 0 ? focusRaw : (items[0] ?? -1);
  const { first, last } = visibleRows(items.length, cols, cell, top, height);

  const counts = useMemo(() => {
    const out = { picks: 0, rejected: 0, all: 0, labels: {} as Record<string, number> };
    for (const it of doc?.items ?? []) {
      if (it.state === PICKED) out.picks++;
      if (it.state === REJECTED) out.rejected++;
      else out.all++;
      for (const l of it.labels ?? []) out.labels[l] = (out.labels[l] ?? 0) + 1;
    }
    return out;
  }, [doc?.items]);
  const labels = useMemo(() => labelsOf({ labels: doc?.labels ?? [] }), [doc?.labels]);

  useEffect(() => {
    if (usePicks.getState().lineupCols !== cols) usePicks.setState({ lineupCols: cols });
  }, [cols]);

  // The focused card stays in view when the keys move it.
  useEffect(() => {
    const at = items.indexOf(focus);
    if (!el || at < 0) return;
    const y = Math.floor(at / cols) * cell;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + cell > el.scrollTop + height) el.scrollTop = y + cell - height + PAD;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  const { drag, start } = useMoveDrag({
    list: items,
    itemsFor: (i) => (sel.has(i) ? selArr : [i]),
    locate: (x, y) => {
      const r = innerRef.current?.getBoundingClientRect();
      return r ? lineupSlot(x - r.left, y - r.top, size, cols, items.length) : null;
    },
    scroller: () => el,
  });

  if (!doc) return null;
  const s = usePicks.getState();
  const ranking = !!liveRank(doc.rank);
  const own = hasOwnOrder(doc);
  const orderLabel = ranking ? "Use the ranking's order" : "Back to shooting order";

  // ---- chips ----
  const chips: { id: LineupFilter; label: string; n: number; color?: string; tip: string }[] = [
    { id: "picks", label: "Picks", n: counts.picks, tip: "Pictures you picked" },
    { id: `label:${FAV}`, label: "Favorites", n: counts.labels[FAV] ?? 0, color: "heart", tip: "Pictures with a heart" },
    ...labels.filter((l) => !l.builtin).map((l) => ({ id: `label:${l.id}` as LineupFilter, label: l.name, n: counts.labels[l.id] ?? 0, color: l.color, tip: `Pictures labelled ${l.name}` })),
    { id: "all", label: "All", n: counts.all, tip: "Every picture except the rejected ones" },
    { id: "rejected", label: "Rejected", n: counts.rejected, tip: "Pictures you rejected" },
  ];
  const widths = Object.fromEntries(chips.map((c) => [c.id, CHIP_WIDTH(c.label)]));
  const moreItems = (): MenuItem[] => [
    ...(own ? [{ id: "order", label: orderLabel, icon: "undo-2", tip: "Forget the order you arranged", onSelect: () => usePicks.getState().useRankingOrder() }] : []),
    { id: "all", label: "Select all", icon: "list-checks", tip: "Select every shown picture", onSelect: () => usePicks.setState({ lineupSel: items.slice() }) },
    { id: "place", label: "Move to place…", icon: "arrow-up-to-line", tip: "Move the selected pictures to a place", onSelect: () => usePicks.getState().setLineupPlacing(true) },
    { id: "labels", label: "Labels…", icon: "tag", tip: "Rename, recolour or delete your labels", onSelect: () => setManaging(true) },
  ];

  const out = [];
  for (let r = first; r <= last; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      const i = items[k];
      const it = i === undefined ? undefined : doc.items[i];
      if (i === undefined || !it) continue;
      out.push(
        <LineupCard
          key={i}
          item={it}
          i={i}
          place={k + 1}
          size={size}
          x={c * cell}
          y={r * cell}
          focused={i === focus}
          selected={sel.has(i)}
          dragging={!!drag && drag.items.includes(i)}
          items={items}
          sel={selArr}
          start={start}
        />,
      );
    }
  }
  const caret = drag && items.length > 0 ? lineupCaret(drag.slot, items.length, cols, size) : null;

  return (
    <div className={styles.lineup} data-testid="lineup" data-size={size}>
      <div className={styles.lineupStrip}>
        <div className={styles.lineupChips}>
          <OneLineBar
            widths={widths}
            aria-label="Show"
            overflow={(keys) => keys.flatMap((k) => chips.filter((c) => c.id === k).map((c) => ({ id: c.id, label: `${c.label} (${c.n})`, tip: c.tip, onSelect: () => usePicks.getState().setLineupFilter(c.id) })))}
          >
            {chips.map((c) => (
              <button key={c.id} type="button" className={styles.chip} aria-pressed={c.id === filter} data-tip={c.tip} data-testid="lineup-chip" onClick={() => s.setLineupFilter(c.id)}>
                {c.color === "heart" ? (
                  <span className={styles.labelHeart}><Icon name="heart" size={12} /></span>
                ) : c.color ? (
                  <span className={styles.labelDot} style={{ background: labelColor(c.color) }} />
                ) : null}
                <span>{c.label}</span>
                <span className={styles.chipCount}>{num(c.n)}</span>
              </button>
            ))}
          </OneLineBar>
        </div>
        <div className={styles.lineupEnd}>
          <SegmentedControl
            size="sm"
            aria-label="Card size"
            value={String(size)}
            onChange={(v) => usePicks.getState().setLineupSize(Number(v))}
            options={LINEUP_SIZES.map((n) => ({ value: String(n), label: SIZE_LABELS[n] ?? String(n), tip: `Cards ${n} px wide` }))}
          />
          <UpscalePicks items={items} variant="icon" title={`Upscale these ${items.length}`} />
          <MenuButton label="More" icon="ellipsis" size="sm" variant="ghost" items={moreItems} tip="Order, select all, move to a place, labels" />
        </div>
      </div>
      {ranking && own && (
        <p className={styles.lineupDiffers} data-testid="lineup-differs">
          Your order differs from the ranking ·{" "}
          <button type="button" className={styles.linkButton} onClick={() => s.useRankingOrder()}>
            {orderLabel}
          </button>
        </p>
      )}
      {placing && <PlaceField items={items} total={items.length} />}
      {items.length === 0 ? (
        <EmptyState
          icon="images"
          title={filter === "picks" ? "Nothing is picked yet" : filter === "rejected" ? "Nothing is rejected" : filter === "all" ? "No pictures here" : "No pictures carry this label"}
          body={filter === "picks" ? "Pick with P anywhere, or show All." : "Pick or label pictures anywhere and they show up here."}
          action={
            filter !== "all" ? (
              <Button size="sm" variant="secondary" onClick={() => s.setLineupFilter("all")}>
                Show All
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div
          className={styles.lineupScroll}
          ref={setEl}
          onScroll={(e) => {
            setTop(e.currentTarget.scrollTop);
            if (usePicks.getState().hover >= 0) usePicks.getState().setHover(-1);
          }}
          role="listbox"
          aria-label="Your order"
          aria-multiselectable
          data-testid="lineup-grid"
        >
          <div className={styles.lineupInner} ref={innerRef} style={{ height: rows * cell }} data-testid="lineup-inner">
            {out}
            {caret && <span className={styles.moveCaret} style={caret} data-testid="move-caret" aria-hidden />}
          </div>
        </div>
      )}
      {drag && <MoveGhost drag={drag} />}
      {managing && <LabelManager onClose={() => setManaging(false)} />}
    </div>
  );
}

/** Where the insertion caret goes for a drop at `slot` (relative to the grid's origin). */
export function lineupCaret(slot: number, total: number, cols: number, size: number): { left: number; top: number; height: number } | null {
  const cell = size + GAP;
  if (total <= 0) return null;
  const after = slot >= total;
  const k = after ? total - 1 : Math.max(0, slot);
  // The same place caretAt() gives for card rectangles laid out in this grid.
  const left = (k % cols) * cell + (after ? size + GAP / 2 : -GAP / 2) - 1;
  return { left, top: Math.floor(k / cols) * cell, height: size };
}
