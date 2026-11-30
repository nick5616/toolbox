/**
 * "This or this?": the picture being placed on the left, a ranked one on the
 * right. Each answer halves (or gallops through) where it can still go; the
 * ladder above shows the ranking so far, the part still open and where the
 * right-hand picture stands.
 */
import { Button, EmptyState } from "@/components";
import { useEffect } from "react";
import { loadThumb } from "@/lib/thumbs";
import { pickedCount } from "./logic";
import { estimateQuestions, exactTopFor, type Question } from "./rank";
import { usePicks } from "./store";
import { ZoomPane } from "./ZoomPane";
import styles from "./Picks.module.css";

const num = (n: number) => n.toLocaleString("en-US");

/** Where the picture can still go: "somewhere from #12 to #40", "at #7", or "… or below the top 100". */
export function openText(q: Question): string {
  if (q.below > 0) return q.from > q.below ? `below the top ${num(q.below)}` : `somewhere from #${num(q.from)} to #${num(q.below)}, or below the top ${num(q.below)}`;
  return q.from === q.to ? `at #${num(q.from)}` : `somewhere from #${num(q.from)} to #${num(q.to)}`;
}

/** The two ways to rank: every place exact, or an exact top with the rest below it. */
export function RankChooser({ compact = false }: { compact?: boolean }) {
  const total = usePicks((s) => s.doc?.items.length ?? 0);
  const target = usePicks((s) => s.doc?.target ?? 20);
  if (total === 0) return null;
  const top = exactTopFor(target, total);
  const all = estimateQuestions(total);
  const some = estimateQuestions(total, top);
  const start = (exact: number) => usePicks.getState().startRank(exact);
  return (
    <div className={compact ? styles.rankChoiceCompact : styles.rankChoice} data-testid="rank-chooser">
      {!compact && (
        <p className={styles.rankChoiceIntro}>
          Every picture meets a few of the others, two at a time: you say which is better, and each answer halves where it can still go. It starts where pictures like it ended up, so your picks, rejects and stars save
          questions. Stop whenever you like; every answer is kept.
        </p>
      )}
      <button type="button" className={styles.rankOption} onClick={() => start(0)} data-testid="rank-all">
        <span className={styles.rankOptionTitle}>Every picture, in exact order</span>
        <span className={styles.rankOptionBody}>
          #1 to #{num(total)}, every place settled. About {num(all)} questions.
        </span>
      </button>
      {top < total && (
        <button type="button" className={styles.rankOption} onClick={() => start(top)} data-testid="rank-top">
          <span className={styles.rankOptionTitle}>The top {num(top)} in exact order</span>
          <span className={styles.rankOptionBody}>
            Every picture still meets the #{num(top)}; those that don't beat it go below, in the order they came. About {num(some)} questions.
          </span>
        </button>
      )}
    </div>
  );
}

/** The ranking so far as a bar: the part still open, and the picture it's compared with. */
export function Ladder({ q }: { q: Question }) {
  const slots = q.size + 1;
  const line = q.below > 0 ? (q.below / slots) * 100 : -1;
  const left = ((q.from - 1) / slots) * 100;
  const width = ((q.to - q.from + 1) / slots) * 100;
  const probe = ((q.againstRank - 0.5) / slots) * 100;
  return (
    <div className={styles.ladder} role="img" aria-label={`Ranking of ${q.size}: this picture goes ${openText(q)}`} data-testid="rank-ladder">
      <span className={styles.ladderEnd}>Best</span>
      <div className={styles.ladderTrack}>
        <div className={styles.ladderOpen} style={{ left: `${left}%`, width: `max(3px, ${width}%)` }} />
        {line >= 0 && <div className={styles.ladderLine} style={{ left: `${line}%` }} data-tip={`The exact top ${num(q.below)} ends here`} />}
        <div className={styles.ladderProbe} style={{ left: `${probe}%` }} />
      </div>
      <span className={styles.ladderEnd}>#{num(q.size)}</span>
      <span className={styles.ladderText} data-testid="rank-open">
        It goes {openText(q)}
      </span>
    </div>
  );
}

/** Warms the next pictures the search may show (both halves' middles). */
function usePreload(q: Question | null) {
  const paths = usePicks((s) => {
    const r = s.doc?.rank;
    if (!q || !r || !s.doc) return "";
    const lo = q.from - 1;
    const hi = q.to - 1;
    const k = q.againstRank - 1;
    const near = [(lo + k) >> 1, (k + 1 + hi) >> 1].map((x) => r.ranked[x]).filter((x): x is number => x !== undefined);
    return near.map((i) => s.doc?.items[i]?.path ?? "").join("\n");
  });
  useEffect(() => {
    for (const p of paths.split("\n")) if (p) void loadThumb(p, 1024).catch(() => undefined);
  }, [paths]);
}

export function ThisOrThis() {
  const doc = usePicks((s) => s.doc);
  const q = usePicks((s) => s.rankQ);
  const done = usePicks((s) => s.rankDone);
  const canUndo = usePicks((s) => (s.doc?.rank?.answers.length ?? 0) > 0);
  usePreload(q);
  if (!doc) return null;
  const s = usePicks.getState();
  const ranked = doc.rank?.ranked.length ?? 0;
  if (!doc.rank) {
    return (
      <div className={styles.narrow} data-testid="rank-start">
        <div className={styles.narrowHead}>
          <span className={styles.narrowTitle}>This or this?</span>
          <span className={styles.narrowMeta}>Rank all {num(doc.items.length)} pictures by comparing them two at a time</span>
          <span style={{ flex: 1 }} />
          <Button size="sm" variant="secondary" kbd="Esc" onClick={() => s.stopRank()}>
            Back
          </Button>
        </div>
        <div className={styles.rankDone}>
          <RankChooser />
        </div>
      </div>
    );
  }
  if (done || !q) {
    const target = doc.target;
    const picked = pickedCount(doc);
    return (
      <div className={styles.rankDone} data-testid="rank-done">
        <EmptyState
          icon="trophy"
          title={`All ${num(ranked)} pictures are ranked`}
          body={`Pick the top ${target} to make them your picks${picked > 0 ? ` (you have ${picked} picked now)` : ""}, or look through the ranking in the Ranking panel.`}
          action={
            <span className={styles.actions}>
              <Button variant="primary" icon="check-check" onClick={() => s.pickTopRanked(target)}>
                Pick the top {target}
              </Button>
              <Button variant="secondary" kbd="U" disabled={!canUndo} onClick={() => s.rankUndo()}>
                Take back the last answer
              </Button>
              <Button variant="ghost" kbd="Esc" onClick={() => s.stopRank()}>
                Back to the pictures
              </Button>
            </span>
          }
        />
      </div>
    );
  }
  const a = doc.items[q.item];
  const b = doc.items[q.against];
  if (!a || !b) return null;
  return (
    <div className={styles.narrow} data-testid="rank">
      <div className={styles.narrowHead}>
        <span className={styles.narrowTitle}>This or this?</span>
        <span className={styles.rankMeta} data-testid="rank-meta" data-tip={`Placing picture ${num(q.placed + 1)} of ${num(q.total)}; about ${num(q.left)} questions left for the whole ranking`}>
          Placing picture {num(q.placed + 1)} of {num(q.total)} · about {num(q.left)} {q.left === 1 ? "question" : "questions"} left
        </span>
        <Button size="sm" variant="secondary" icon="equal" kbd="↓" data-tip="They're about as good: put the new picture right below this one" onClick={() => s.rankAnswer("s")}>
          About the same
        </Button>
        <Button size="sm" variant="ghost" icon="undo-2" kbd="U" disabled={!canUndo} data-tip="Take back the last answer" onClick={() => s.rankUndo()}>
          Undo
        </Button>
        <Button size="sm" variant="secondary" kbd="Esc" data-tip="Stop for now; the ranking keeps every answer and carries on where you left off" onClick={() => s.stopRank()}>
          Stop
        </Button>
      </div>
      <Ladder q={q} />
      <div className={styles.narrowPair}>
        {(
          [
            ["b", a, "←", "New", "The picture being placed"],
            ["w", b, "→", `#${num(q.againstRank)}`, `Ranked #${num(q.againstRank)} of ${num(q.size)} so far`],
          ] as const
        ).map(([ans, it, arrow, tag, tip]) => (
          <div key={ans} className={styles.narrowSide}>
            <ZoomPane item={it} />
            <span className={styles.rankTag} data-tip={tip}>
              {tag}
            </span>
            <div className={styles.narrowChoose}>
              <Button variant="primary" size="sm" data-tip={`This one is better (${arrow})`} onClick={() => usePicks.getState().rankAnswer(ans)}>
                {ans === "b" ? `${arrow} This one` : `This one ${arrow}`}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
