import { Button, IconButton } from "@/components";
import { OneLineBar } from "@/workspace";
import { suggest } from "./actions";
import { NONE, PICKED, REJECTED, counter, suggestedCount, undecidedCount } from "./logic";
import { liveRank } from "./rank";
import { usePicks } from "./store";
import { Filmstrip } from "./Stage";
import styles from "./Picks.module.css";

const WIDTHS = { rank: 80, elim: 110, counter: 200, narrow: 150, suggest: 150, accept: 150, stars: 120, pick: 80, reject: 90, compare: 110, note: 90, grid: 40, unmark: 36, done: 110 };

/** "17 / 20 picked": always visible, coloured by where you are against the target. */
export function Counter() {
  const doc = usePicks((s) => s.doc);
  if (!doc) return null;
  const c = counter(doc);
  const left = undecidedCount(doc);
  return (
    <span className={styles.counterWrap}>
      <span className={[styles.counter, c.action === "narrow" && styles.counterOver, c.action === "" && styles.counterDone].filter(Boolean).join(" ")} role="status" aria-label={c.label} data-testid="counter">
        {c.label}
      </span>
      <span className={styles.toDecide} data-testid="to-decide" data-tip="Pictures you haven't picked or rejected yet">
        {left === 0 ? "all decided" : `${left.toLocaleString()} to go`}
      </span>
    </span>
  );
}

function Stars() {
  const stars = usePicks((s) => s.doc?.items[s.mode === "compare" ? (s.compareSet[s.compareFocus] ?? s.cursor) : s.cursor]?.stars ?? 0);
  return (
    <span className={styles.starRow} role="group" aria-label="Stars">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          className={styles.starBtn}
          data-on={n <= stars ? "" : undefined}
          aria-label={`${n} ${n === 1 ? "star" : "stars"}`}
          aria-pressed={n === stars}
          data-tip={n === stars ? `${n} ${n === 1 ? "star" : "stars"}: click again to clear` : `${n} ${n === 1 ? "star" : "stars"}`}
          data-tip-kbd={String(n)}
          onClick={() => {
            const s = usePicks.getState();
            s.starsAt(s.mode === "compare" ? (s.compareSet[s.compareFocus] ?? s.cursor) : s.cursor, n === stars ? 0 : n);
          }}
        >
          {n <= stars ? "★" : "☆"}
        </button>
      ))}
    </span>
  );
}

/** Counter, stars, Pick / Reject, Compare, Note: one line that never wraps, then the filmstrip of the burst. */
export function Bottom() {
  const doc = usePicks((s) => s.doc);
  const mode = usePicks((s) => s.mode);
  const suggestEmpty = usePicks((s) => s.suggestEmpty);
  const ready = usePicks((s) => (s.doc?.analyzed ?? 0) > 0);
  if (!doc) return null;
  const c = counter(doc);
  const sug = suggestedCount(doc);
  const s = usePicks.getState();
  const target = () => {
    const st = usePicks.getState();
    return st.mode === "compare" ? (st.compareSet[st.compareFocus] ?? st.cursor) : st.cursor;
  };
  const cur = mode === "narrow" ? undefined : doc.items[target()];
  const pickedHere = cur?.state === PICKED;
  const rejectedHere = cur?.state === REJECTED;
  const noteSet = !!cur?.note;
  const disabled = mode === "narrow" || mode === "start" || mode === "rank" || mode === "elim";

  const items = [
    <Counter key="counter" />,
    c.action === "narrow" ? (
      <Button key="narrow" size="sm" variant="secondary" icon="arrow-left-right" data-tip={`Answer "Which one?" until exactly ${c.target} are left`} onClick={() => void s.startNarrow()}>
        Narrow to {c.target}
      </Button>
    ) : c.action === "suggest" && sug === 0 ? (
      <Button
        key="suggest"
        size="sm"
        variant="secondary"
        icon="sparkles"
        data-tip={ready ? (suggestEmpty ? "Nothing new to suggest" : "Propose one sharp, well exposed picture per group, spread across setups") : "Waiting for the pictures to be grouped"}
        aria-disabled={!ready || undefined}
        onClick={() => ready && void suggest()}
      >
        Suggest a start
      </Button>
    ) : sug > 0 ? (
      <Button key="accept" size="sm" variant="secondary" icon="check-check" data-tip="Turn every suggestion into a pick (or press P on one picture to accept just that one)" onClick={() => s.acceptAll()}>
        Accept all {sug}
      </Button>
    ) : (
      <span key="done" className={styles.hint}>
        Right on target
      </span>
    ),
    <Stars key="stars" />,
    <Button
      key="pick"
      size="sm"
      variant={pickedHere ? "primary" : "secondary"}
      icon="check"
      kbd="P"
      aria-pressed={pickedHere}
      aria-disabled={disabled || undefined}
      data-tip={mode === "compare" ? "Pick this one; the others become \"not this one\" and the next burst comes up" : pickedHere ? "Picked. Pick again to move on, U to unmark" : "Pick and go to the next undecided picture (Shift+P picks and stays)"}
      onClick={() => !disabled && (mode === "compare" ? s.pickInCompare() : s.decide(target(), PICKED))}
    >
      Pick
    </Button>,
    <Button
      key="reject"
      size="sm"
      variant={rejectedHere ? "danger" : "secondary"}
      icon="x"
      kbd="X"
      aria-pressed={rejectedHere}
      aria-disabled={disabled || undefined}
      data-tip={mode === "compare" ? "Reject this one" : rejectedHere ? "Rejected. Reject again to move on, U to unmark" : "Reject and go to the next undecided picture (Shift+X rejects and stays)"}
      onClick={() => !disabled && s.decide(target(), REJECTED, mode !== "compare")}
    >
      Reject
    </Button>,
    <IconButton
      key="unmark"
      size="sm"
      icon="rotate-ccw"
      label="Unmark (Ctrl+Z takes back the last pick or reject)"
      kbd="U"
      disabled={disabled || cur?.state === NONE}
      onClick={() => s.markAt(target(), NONE)}
    />,
    <Button
      key="compare"
      size="sm"
      variant="secondary"
      icon="columns-2"
      kbd="C"
      aria-pressed={mode === "compare"}
      aria-disabled={disabled || undefined}
      data-tip={mode === "compare" ? "Back to one picture" : "Compare this burst side by side"}
      onClick={() => !disabled && (mode === "compare" ? s.setMode("loupe") : s.startCompare())}
    >
      Compare
    </Button>,
    <Button
      key="rank"
      size="sm"
      variant="secondary"
      icon="list-ordered"
      kbd="R"
      aria-pressed={mode === "rank"}
      aria-disabled={mode === "narrow" || undefined}
      data-tip={liveRank(doc.rank) ? 'Carry on ranking by "This or this?" (within setups, then across them)' : 'Rank every picture by answering "This or this?": within setups first, then across them'}
      onClick={() => mode !== "narrow" && (mode === "rank" ? s.stopRank() : s.startRank())}
    >
      Rank
    </Button>,
    <Button
      key="elim"
      size="sm"
      variant="secondary"
      icon="list-filter"
      kbd="E"
      aria-pressed={mode === "elim"}
      aria-disabled={mode === "narrow" || undefined}
      data-tip={doc.elim && doc.elim.done === 0 ? "Carry on eliminating: sets halved round by round, then merged until your picks are left" : "Eliminate in rounds: halve every set, merge the survivors, then choose who goes through"}
      onClick={() => mode !== "narrow" && (mode === "elim" ? s.stopElim() : s.startElimMode())}
    >
      Eliminate
    </Button>,
    <Button key="note" size="sm" variant="secondary" icon="pencil" kbd="N" aria-disabled={disabled || undefined} data-tip={noteSet ? "Edit this picture's note" : "Add a note for the photographer"} onClick={() => !disabled && s.setNoting(true)}>
      {noteSet ? "Note ✓" : "Note"}
    </Button>,
    <IconButton key="grid" size="sm" icon="grid-3x3" label={mode === "grid" ? "Back to the loupe" : "Grid of this setup"} kbd="G" pressed={mode === "grid"} onClick={() => s.setMode(mode === "grid" ? "loupe" : "grid")} />,
  ];

  return (
    <div className={styles.bottom}>
      {mode !== "narrow" && mode !== "grid" && mode !== "rank" && mode !== "elim" && <Filmstrip />}
      <div className={styles.barRow}>
        <OneLineBar
          widths={WIDTHS}
          aria-label="Picks"
          overflow={(keys) =>
            keys.map((k) => ({
              id: k,
              label: { narrow: "Narrow", suggest: "Suggest a start", accept: "Accept all", stars: "Stars", pick: "Pick", reject: "Reject", rank: "Rank", elim: "Eliminate", unmark: "Unmark", compare: "Compare", note: "Note", grid: "Grid" }[k] ?? k,
              onSelect: () => {
                if (k === "pick") {
                  if (usePicks.getState().mode === "compare") s.pickInCompare();
                  else s.decide(target(), PICKED);
                } else if (k === "reject") s.decide(target(), REJECTED, usePicks.getState().mode !== "compare");
                else if (k === "unmark") s.markAt(target(), NONE);
                else if (k === "compare") s.startCompare();
                else if (k === "note") s.setNoting(true);
                else if (k === "grid") s.setMode("grid");
                else if (k === "rank") s.startRank();
                else if (k === "elim") {
                  if (usePicks.getState().mode === "elim") s.stopElim();
                  else s.startElimMode();
                }
                else if (k === "narrow") void s.startNarrow();
                else if (k === "suggest") void suggest();
                else if (k === "accept") s.acceptAll();
              },
            }))
          }
        >
          {items}
        </OneLineBar>
      </div>
    </div>
  );
}
