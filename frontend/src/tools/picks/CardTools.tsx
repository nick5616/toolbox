/**
 * What every picture card carries (docs/specs/picks-free.md §7): the hover
 * toolbar (Pick, Favorite, Reject, Labels, Look closer), the label dots, the
 * label menu (T) and its manager, and the ghost that follows a card being
 * dragged. Nothing here toggles a card underneath: the toolbar swallows its
 * own pointer and click events.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type SyntheticEvent } from "react";
import { ConfirmDialog, Icon, IconButton, Modal, TextField } from "@/components";
import { useThumbState } from "@/lib/thumbs";
import { FAV, LABEL_COLORS, MAX_LABEL_NAME, addLabelProblem, hasLabel, labelsOf, withLabel, type LabelColor } from "./labels";
import { PICKED, REJECTED, baseName } from "./logic";
import { usePicks } from "./store";
import type { DragView } from "./useMoveDrag";
import styles from "./Picks.module.css";

export interface CardToolsProps {
  /** The picture (item index). */
  item: number;
  /** The pictures the buttons act on when this card is among them (Lineup's selection). */
  group?: number[];
  /** The list the inspector walks from this card. */
  list?: number[];
}

/** The CSS colour of a label colour id. */
export function labelColor(color: string): string {
  return `var(--label-${(LABEL_COLORS as readonly string[]).includes(color) ? color : "gray"})`;
}

const swallow = (e: SyntheticEvent) => e.stopPropagation();

/** The hover toolbar of a card: Pick, Favorite, Reject, Labels, Look closer. Show it with the card's `:hover` / `:focus-within` (see `[data-card]` in the stylesheet). */
export function CardTools({ item, group, list }: CardToolsProps) {
  const targets = group && group.includes(item) ? group : [item];
  const picked = usePicks((s) => targets.every((i) => s.doc?.items[i]?.state === PICKED));
  const rejected = usePicks((s) => targets.every((i) => s.doc?.items[i]?.state === REJECTED));
  const fav = usePicks((s) => targets.every((i) => hasLabel(s.doc?.items[i], FAV)));
  const act = usePicks.getState;
  return (
    <div
      className={styles.cardTools}
      role="toolbar"
      aria-label="Mark this picture"
      data-card-tools=""
      onPointerDown={swallow}
      onMouseDown={swallow}
      onClick={swallow}
      onDoubleClick={swallow}
      onKeyDown={(e) => {
        // Enter and Space press the focused button; the stage's keys must not also act.
        if (e.key === "Enter" || e.key === " ") e.stopPropagation();
      }}
    >
      <IconButton size="sm" icon="check" label="Mark as pick" data-tip={picked ? "Picked: click to unpick" : "Pick"} kbd="P" pressed={picked} onClick={() => act().togglePick(targets)} />
      <IconButton size="sm" icon="heart" label="Mark as favorite" data-tip={fav ? "Favorite: click to remove" : "Favorite"} kbd="F" pressed={fav} className={fav ? styles.favOn : undefined} onClick={() => act().toggleLabelOn(targets, FAV)} />
      <IconButton size="sm" icon="x" label="Mark as reject" data-tip={rejected ? "Rejected: click to unreject" : "Reject"} kbd="X" pressed={rejected} onClick={() => act().toggleReject(targets)} />
      <IconButton size="sm" icon="tag" label="Labels…" kbd="T" onClick={() => act().openLabelMenu(targets)} />
      <IconButton size="sm" icon="maximize-2" label="Look closer" kbd="V" onClick={() => (list ? act().openInspect(item, list) : act().openInspect(item))} />
    </div>
  );
}

const MAX_DOTS = 4;

/** A heart for a favourite and up to four colour dots, then "+n"; the tooltip names them. Nothing when the picture has no labels. */
export function LabelDots({ item }: { item: number }) {
  const it = usePicks((s) => s.doc?.items[item]);
  const own = usePicks((s) => s.doc?.labels);
  const shown = useMemo(() => {
    const all = labelsOf({ labels: own ?? [] }).filter((l) => hasLabel(it, l.id));
    return { fav: all.some((l) => l.id === FAV), dots: all.filter((l) => l.id !== FAV), names: all.map((l) => l.name).join(", ") };
  }, [it, own]);
  if (!shown.fav && shown.dots.length === 0) return null;
  return (
    <span className={styles.labelDots} data-testid="label-dots" data-tip={shown.names} aria-label={`Labels: ${shown.names}`}>
      {shown.fav && (
        <span className={styles.labelHeart}>
          <Icon name="heart" size={12} />
        </span>
      )}
      {shown.dots.slice(0, MAX_DOTS).map((l) => (
        <span key={l.id} className={styles.labelDot} style={{ background: labelColor(l.color) }} data-label={l.id} />
      ))}
      {shown.dots.length > MAX_DOTS && <span className={styles.labelMore}>+{shown.dots.length - MAX_DOTS}</span>}
    </span>
  );
}

// ---- the label menu (T) ----

const MENU_W = 232;

/** The label menu for store.labelMenu: a checklist (1–9 toggles), a field for a new label, and "Edit labels…". Mount it once in the stage's positioned box. */
export function LabelMenu() {
  const menu = usePicks((s) => s.labelMenu);
  const doc = usePicks((s) => s.doc);
  const layer = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [managing, setManaging] = useState(false);
  const items = menu?.items ?? [];
  const first = items[0] ?? -1;
  const open = menu !== null && !!doc;

  useEffect(() => {
    if (!open) return;
    setName("");
    panel.current?.focus();
  }, [open, first]);

  // Anchored on the card of the first picture; centred when it isn't found.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const host = layer.current?.parentElement;
    const anchor = host?.querySelector<HTMLElement>(`[data-item="${first}"]`);
    if (!host || !anchor) {
      setPos(null);
      return;
    }
    const h = host.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    if (h.width === 0 || a.width === 0) {
      setPos(null);
      return;
    }
    const mh = panel.current?.offsetHeight || 280;
    const left = Math.max(4, Math.min(a.left - h.left, h.width - MENU_W - 4));
    const below = a.bottom - h.top + 4;
    const top = below + mh <= h.height ? below : Math.max(4, a.top - h.top - mh - 4);
    setPos({ left, top });
  }, [open, first, doc?.labels?.length]);

  // A click outside closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (panel.current && !panel.current.contains(e.target as Node)) usePicks.getState().closeLabelMenu();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  const labels = useMemo(() => labelsOf({ labels: doc?.labels ?? [] }), [doc?.labels]);
  const manager = managing ? <LabelManager onClose={() => setManaging(false)} /> : null;
  if (!open || !doc) return <>{manager}</>;
  const s = usePicks.getState();
  const stateOf = (id: string): boolean | "mixed" => {
    const n = items.filter((i) => hasLabel(doc.items[i], id)).length;
    return n === 0 ? false : n === items.length ? true : "mixed";
  };
  const problem = name.trim() ? addLabelProblem(doc, name) : "";
  const add = () => {
    if (!name.trim() || addLabelProblem(doc, name)) return;
    if (s.addLabel(name.trim(), undefined, items)) setName("");
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      s.closeLabelMenu();
      return;
    }
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    if (/^[1-9]$/.test(e.key)) {
      const l = labels[Number(e.key) - 1];
      if (l) {
        e.preventDefault();
        e.stopPropagation();
        s.toggleLabelOn(items, l.id);
      }
    } else if (e.key === "t" || e.key === "T") {
      e.preventDefault();
      e.stopPropagation();
      s.closeLabelMenu();
    }
  };
  const one = items.length === 1 ? doc.items[first] : undefined;
  const title = one ? one.camera || baseName(one.path) : `${items.length} pictures`;
  return (
    <>
      <div ref={layer} className={styles.menuLayer}>
        <div
          ref={panel}
          className={styles.labelMenu}
          style={pos ? { left: pos.left, top: pos.top } : undefined}
          data-centered={pos ? undefined : ""}
          role="menu"
          aria-label={`Labels for ${title}`}
          tabIndex={-1}
          data-testid="label-menu"
          onKeyDown={onKeyDown}
          onClick={swallow}
          onDoubleClick={swallow}
          onPointerDown={swallow}
        >
          <div className={styles.labelMenuTitle}>{title}</div>
          {labels.map((l, k) => {
            const on = stateOf(l.id);
            return (
              <button
                key={l.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                className={styles.labelRow}
                data-on={on === true ? "" : undefined}
                data-tip={on === true ? `Take "${l.name}" off` : `Put "${l.name}" on`}
                data-tip-kbd={k < 9 ? String(k + 1) : undefined}
                onClick={() => s.toggleLabelOn(items, l.id)}
              >
                {l.id === FAV ? (
                  <span className={styles.labelHeart}>
                    <Icon name="heart" size={14} />
                  </span>
                ) : (
                  <span className={styles.labelSwatch} style={{ background: labelColor(l.color) }} />
                )}
                <span className={styles.labelName}>{l.name}</span>
                <span className={styles.labelCheck}>{on === true ? <Icon name="check" size={14} /> : on === "mixed" ? "–" : ""}</span>
                {k < 9 && <span className={styles.labelKey}>{k + 1}</span>}
              </button>
            );
          })}
          <div className={styles.labelNew}>
            <TextField
              size="sm"
              aria-label="New label"
              placeholder="New label…"
              value={name}
              maxLength={MAX_LABEL_NAME + 8}
              invalid={!!problem}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add();
                }
              }}
            />
            {problem && (
              <span className={styles.menuProblem} role="alert">
                {problem}
              </span>
            )}
          </div>
          <button
            type="button"
            role="menuitem"
            className={styles.labelRow}
            onClick={() => {
              s.closeLabelMenu();
              setManaging(true);
            }}
          >
            <Icon name="pencil" size={14} />
            <span className={styles.labelName}>Edit labels…</span>
          </button>
        </div>
      </div>
      {manager}
    </>
  );
}

// ---- the label manager ----

function ManagerRow({ id, name, color, count, onDelete }: { id: string; name: string; color: LabelColor; count: number; onDelete: () => void }) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const commit = () => {
    const next = draft.trim();
    if (!next) setDraft(name);
    else if (next !== name) usePicks.getState().editLabel(id, { name: next });
  };
  return (
    <li className={styles.manageRow} data-testid="manage-row" data-label={id}>
      <TextField
        size="sm"
        aria-label={`Name of ${name}`}
        value={draft}
        maxLength={MAX_LABEL_NAME}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape" && draft !== name) {
            e.preventDefault();
            e.stopPropagation();
            setDraft(name);
          }
        }}
      />
      <span className={styles.swatches} role="group" aria-label={`Colour of ${name}`}>
        {LABEL_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className={styles.swatch}
            style={{ background: labelColor(c) }}
            aria-label={c}
            aria-pressed={c === color}
            data-tip={c}
            onClick={() => usePicks.getState().editLabel(id, { color: c })}
          />
        ))}
      </span>
      <span className={styles.manageCount} data-tip={`${count} ${count === 1 ? "picture carries" : "pictures carry"} this label`}>
        {count}
      </span>
      <IconButton size="sm" icon="trash-2" label={`Delete ${name}`} onClick={onDelete} />
    </li>
  );
}

/** Rename, recolour and delete the session's own labels (Favorite is built in). Delete asks first and says how many pictures carry the label. */
export function LabelManager({ onClose }: { onClose: () => void }) {
  const doc = usePicks((s) => s.doc);
  const [confirm, setConfirm] = useState<string | null>(null);
  if (!doc) return null;
  const own = labelsOf(doc).filter((l) => !l.builtin);
  const target = own.find((l) => l.id === confirm);
  const count = target ? withLabel(doc, target.id).length : 0;
  return (
    <>
      <Modal wide title="Labels" confirmLabel="Done" onConfirm={onClose} onClose={onClose}>
        <p className={styles.hint}>
          <span className={styles.labelHeart}>
            <Icon name="heart" size={12} />
          </span>{" "}
          Favorite is always there. Your own labels belong to this session.
        </p>
        {own.length === 0 ? (
          <p className={styles.hint}>No labels of your own yet. Press T on a picture and type a name to make one.</p>
        ) : (
          <ul className={styles.manageList}>
            {own.map((l) => (
              <ManagerRow key={l.id} id={l.id} name={l.name} color={l.color} count={withLabel(doc, l.id).length} onDelete={() => setConfirm(l.id)} />
            ))}
          </ul>
        )}
      </Modal>
      <ConfirmDialog
        open={!!target}
        title={target ? `Delete "${target.name}"?` : ""}
        body={target ? `${count} ${count === 1 ? "picture carries" : "pictures carry"} this label. It comes off ${count === 1 ? "it" : "them"}; nothing else about them changes. Ctrl+Z takes it back.` : undefined}
        confirmLabel="Delete label"
        tone="danger"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (target) usePicks.getState().deleteLabel(target.id);
          setConfirm(null);
        }}
      />
    </>
  );
}

// ---- the ghost of a dragged card ----

/** The thumbnail (with the count when several move) that follows the pointer during a drag. */
export function MoveGhost({ drag }: { drag: DragView }) {
  const path = usePicks((s) => s.doc?.items[drag.items[0] ?? -1]?.path ?? "");
  const t = useThumbState(path, 128, path !== "");
  const n = drag.items.length;
  return (
    <div className={styles.ghost} style={{ left: drag.x + 14, top: drag.y + 14 }} data-testid="move-ghost" aria-hidden>
      {t.status === "ok" ? <img src={t.src} alt="" draggable={false} /> : null}
      {n > 1 && <span className={styles.ghostCount}>{n}</span>}
    </div>
  );
}
