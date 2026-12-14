/**
 * Rounds (SPEC Phase 27 §4): a strip on top, the wall below, in Studio mode so the wall has the whole window.
 * Round 1 Sweep, Round 2 Good enough and Round 3 Flaws (one set at a time), Round 4 Final, screen 5 the Report (SPEC §15).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, ConfirmDialog } from "@/components";
import { currentWindow } from "@/lib/windows";
import { useElementSize } from "@/lib/useElementSize";
import { useUI } from "@/state/ui";
import { stopWarming } from "../actions";
import { PICKED, baseName, type Doc } from "../logic";
import { aspectOf, defaultRows, fitLayout, replayRounds, setsOf, starredBy, type FunnelSet, type RoundNo, type Screen, type Vote } from "../rounds";
import { setRoundsHandlers, usePicks } from "../store";
import { Wall } from "../wall/Wall";
import { markOf, type WallMode } from "./marks";
import { Report } from "./Report";
import { RestOfSet } from "./RestOfSet";
import { Strip } from "./Strip";
import styles from "./RoundsScreen.module.css";

/** The same array while its contents are the same (so memoised children don't redo work). */
function useStableList(list: number[]): number[] {
  const ref = useRef(list);
  const prev = ref.current;
  if (prev !== list && (prev.length !== list.length || prev.some((v, i) => v !== list[i]))) ref.current = list;
  return ref.current;
}

const HINT_KEY = "picks.rounds.hint";

interface Confirm {
  title: string;
  body: ReactNode;
  label: string;
  run: () => void;
}

const nameOf = (doc: Doc, item: number): string => {
  const it = doc.items[item];
  return it ? (it.camera || baseName(it.path)).replace(/\.[^.]+$/, "") : "";
};

export function RoundsScreen() {
  const doc = usePicks((s) => s.doc);
  const id = usePicks((s) => s.id);
  const funnel = doc?.funnel ?? null;
  const replica = currentWindow().kind === "part";

  // Studio mode while Rounds is on screen.
  useEffect(() => {
    if (replica) return;
    useUI.getState().leaseStudio("picks");
    return () => {
      if (useUI.getState().studioLease === "picks") useUI.getState().leaseStudio(null);
    };
  }, [replica]);
  useEffect(
    () => () => {
      if (!replica) stopWarming();
    },
    [replica],
  );

  const st = useMemo(() => (doc ? replayRounds(doc) : null), [doc?.funnel, doc?.items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const chunks = usePicks((s) => s.roundsChunks);
  const rowsPref = usePicks((s) => s.roundsRows);
  const fitPref = usePicks((s) => s.roundsFit);
  const refused = usePicks((s) => s.roundsRefused);
  const hover = usePicks((s) => s.hover);
  const finishedOnce = usePicks((s) => s.roundsFinishedOnce);
  const round = (funnel?.round ?? 1) as Screen;

  const sets = useMemo<FunnelSet[]>(() => (doc ? setsOf(doc, chunks) : []), [doc?.setups, doc?.items.length, chunks]); // eslint-disable-line react-hooks/exhaustive-deps
  const setOf = useMemo(() => {
    const m = new Map<number, FunnelSet>();
    for (const s of sets) for (const i of s.items) m.set(i, s);
    return m;
  }, [sets]);

  // The set rounds: Round 2 (Good enough) shows each set's Round 1 likes, Round 3 (Flaws) its good-enough photos.
  const setRoundNo = round === 2 || round === 3;
  /** The photos a set round takes from a set. */
  const takes = useCallback((i: number) => (st ? (round === 3 ? st.good2[i] === true : st.liked1[i] === true) : false), [st, round]);
  const withItems = useMemo(() => (st && setRoundNo ? sets.filter((s) => s.items.some(takes)) : []), [sets, st, setRoundNo, takes]);
  const visited = useMemo(() => new Set((round === 3 ? funnel?.visited3 : funnel?.visited2) ?? []), [round, funnel?.visited2, funnel?.visited3]);
  // The set on screen is saved in the funnel (set2 / set3); none saved = the first with something to show.
  const savedSet = round === 3 ? funnel?.set3 : round === 2 ? funnel?.set2 : undefined;
  const curSet = useMemo(() => {
    const keyed = savedSet == null ? undefined : withItems.find((s) => s.key === savedSet);
    return keyed ?? withItems[0];
  }, [withItems, savedSet]);
  const curIdx = curSet ? withItems.indexOf(curSet) : -1;

  const rawItems = useMemo(() => {
    if (!doc || !st) return [];
    if (round === 1) return doc.items.map((_, i) => i);
    if (setRoundNo) return curSet ? curSet.items.filter(takes) : [];
    if (round === 4) return doc.items.map((_, i) => i).filter((i) => st.survives[i]);
    return [];
  }, [doc, st, round, setRoundNo, curSet, takes]);
  const items = useStableList(rawItems);

  useEffect(() => {
    if (setRoundNo && curSet && !replica) usePicks.getState().roundsVisit(curSet.key, round as 2 | 3);
  }, [round, setRoundNo, curSet, replica]);

  // Size: rows per screen, with Fit.
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const { width, height } = useElementSize(body);
  const fit = fitPref[round] ?? round !== 1;
  const fitL = useMemo(() => {
    if (!doc || !fit || round === 1 || width <= 0 || height <= 0) return null;
    return fitLayout(items.map((i) => aspectOf(doc, i)), width, height);
  }, [doc, fit, round, items, width, height]);
  const rows = fit ? (fitL?.rows ?? defaultRows(height)) : (rowsPref[round] ?? defaultRows(height));
  useEffect(() => usePicks.getState().setRoundsEff(rows), [rows]);

  const [top, setTop] = useState(-1);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [rest, setRest] = useState(false);
  useEffect(() => usePicks.getState().setRoundsDialog(confirm !== null), [confirm]);
  useEffect(() => setRest(false), [curSet?.key, round]);
  const act = usePicks.getState;
  const [hintGone, setHintGone] = useState(() => {
    try {
      return localStorage.getItem(HINT_KEY) === "1";
    } catch {
      return false;
    }
  });
  const dismissHint = useCallback(() => {
    setHintGone(true);
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      // not remembered
    }
  }, []);
  const vote = useCallback((item: number, v: Vote, star?: boolean) => act().roundsVote(round as RoundNo, item, v, star), [round, act]);
  const voteMany = useCallback(
    (list: number[], v: Vote, anchor: number, star?: boolean) => {
      act().roundsVoteMany(round as RoundNo, list, v, anchor, star);
      dismissHint();
    },
    [round, act, dismissHint],
  );
  const getAnchor = useCallback(() => act().roundsAnchor[round] ?? -1, [round, act]);
  const onVisible = useCallback((list: number[]) => act().setRoundsVisible(list), [act]);
  // A set fits one screen by default (Fit): "everything on screen" in Rounds 2 and 3 is the whole set.
  useEffect(() => {
    if (replica || !setRoundNo) return;
    act().setRoundsVisible(items);
  }, [replica, setRoundNo, items, act]);
  useEffect(() => () => act().setRoundsVisible([]), [act]);
  const marks = useCallback(
    (item: number): -1 | 0 | 1 => (st && round >= 1 && round <= 4 ? markOf(st, round as RoundNo, item) : 0),
    [st, round],
  );
  /** The blue star: 2 super liked in this round, 1 in an earlier one. */
  const starOf = useCallback(
    (item: number): 0 | 1 | 2 => {
      if (!st || round < 1 || round > 4) return 0;
      if (st.stars[round - 1]?.[item]) return 2;
      return starredBy(st, round - 1, item) ? 1 : 0;
    },
    [st, round],
  );

  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!refused) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 450);
    return () => clearTimeout(t);
  }, [refused]);

  // Navigation.
  const goRound = (n: Screen) => act().setRound(n);
  const unvisited = withItems.filter((s) => !visited.has(s.key) && s.key !== curSet?.key);
  const go2 = () => {
    if (!funnel || !st) return;
    if (funnel.seen1 < (doc?.items.length ?? 0) - 1) {
      const n = Math.max(0, funnel.seen1 + 1);
      setConfirm({
        title: "Go to round 2?",
        body: `You've looked at ${n.toLocaleString()} of ${(doc?.items.length ?? 0).toLocaleString()}. Go to round 2 anyway? (Unseen photos don't go on.)`,
        label: "Go to round 2",
        run: () => goRound(2),
      });
    } else goRound(2);
  };
  // Leaving Round 2: a photo in a set with likes that has no answer yet doesn't go on.
  const go3 = () => {
    if (!st) return;
    let photos = 0;
    let inSets = 0;
    for (const s of withItems) {
      const open = s.items.filter((i) => st.liked1[i] && st.v2[i] === 0).length;
      if (open > 0) {
        photos += open;
        inSets++;
      }
    }
    if (photos > 0) {
      setConfirm({
        title: "Go to Flaws?",
        body: `${photos.toLocaleString()} ${photos === 1 ? "photo" : "photos"} in ${inSets} ${inSets === 1 ? "set has" : "sets have"} no answer yet. They don't go on. Go to Flaws?`,
        label: "Go to Flaws",
        run: () => goRound(3),
      });
    } else goRound(3);
  };
  // Leaving Round 3: a set you never opened goes on with all its good-enough photos.
  const go4 = () => {
    if (!st) return;
    const photos = unvisited.reduce((n, s) => n + s.items.filter((i) => st.good2[i]).length, 0);
    if (unvisited.length > 0) {
      setConfirm({
        title: "Go to the final?",
        body:
          unvisited.length === 1
            ? `1 set you haven't looked at goes on with all its photos (${photos} ${photos === 1 ? "photo" : "photos"}). Go to the final?`
            : `${unvisited.length} sets you haven't looked at go on with all their photos (${photos} ${photos === 1 ? "photo" : "photos"}). Go to the final?`,
        label: "Go to the final",
        run: () => goRound(4),
      });
    } else goRound(4);
  };
  const jump = (key: number) => act().setRoundsSet(key);
  const nextSet = () => {
    const n = withItems[curIdx + 1];
    if (n) jump(n.key);
  };
  const prevSet = () => {
    const n = withItems[curIdx - 1];
    if (n) jump(n.key);
  };
  const finish = () => {
    if (!doc || !st || !funnel) return;
    const replaced = doc.items.filter((it, i) => it.state === PICKED && !st.picked[i]).length;
    const short = st.count4 < funnel.cap4;
    const run = () => void act().finishRounds();
    if (!short && replaced === 0) return run();
    const lines: string[] = [];
    if (short) lines.push(`${st.count4} ${st.count4 === 1 ? "pick" : "picks"}, not ${funnel.cap4}. Finish anyway?`);
    else lines.push(`Make these ${st.count4} your picks?`);
    if (replaced > 0) lines.push(`Replaces your ${replaced} earlier ${replaced === 1 ? "pick" : "picks"}.`);
    setConfirm({ title: "Finish", body: lines.join(" "), label: "Finish", run });
  };

  // The next round's tab works any time, through the same check as leaving by the main button.
  const next = ((): { n: Screen; why: string; run: () => void } | null => {
    if (!st) return null;
    if (round === 1) return { n: 2, why: st.count1 === 0 ? "Like at least one photo first" : "", run: go2 };
    if (round === 2) return { n: 3, why: st.count2 === 0 ? "Mark at least one photo good enough first" : "", run: go3 };
    if (round === 3) return { n: 4, why: st.count3 === 0 ? "Every photo was cut: keep at least one" : "", run: go4 };
    return null;
  })();

  const main = (() => {
    if (!st || !funnel) return null;
    if (round === 1) return { label: "Next round →", why: st.count1 === 0 ? "Like at least one photo first" : "", onClick: go2 };
    if (round === 2) {
      if (curIdx >= 0 && curIdx < withItems.length - 1) return { label: "Next set →", why: "", onClick: nextSet };
      return { label: "Next round →", why: st.count2 === 0 ? "Mark at least one photo good enough first" : "", onClick: go3 };
    }
    if (round === 3) {
      if (curIdx >= 0 && curIdx < withItems.length - 1) return { label: "Next set →", why: "", onClick: nextSet };
      return { label: "Next round →", why: st.count3 === 0 ? "Every photo was cut: keep at least one" : "", onClick: go4 };
    }
    if (round === 4) return { label: "Finish", why: st.count4 === 0 ? "Like at least one photo first" : "", onClick: finish };
    return null;
  })();
  const mainRef = useRef(main);
  mainRef.current = main;
  const prevRef = useRef(prevSet);
  prevRef.current = prevSet;
  useEffect(() => {
    setRoundsHandlers({
      main: () => {
        const m = mainRef.current;
        if (m && !m.why) m.onClick();
      },
      prev: () => {
        const r = usePicks.getState().doc?.funnel?.round;
        if (r === 2 || r === 3) prevRef.current();
      },
    });
    return () => setRoundsHandlers(null);
  }, []);

  if (!doc || !funnel || !st) return null;

  const hoverName = hover >= 0 && round <= 4 ? nameOf(doc, hover) : "";
  const topSet = top >= 0 ? setOf.get(top) : undefined;
  const label = round === 5 ? "" : setRoundNo ? (curSet?.name ?? "") : topSet ? `${topSet.name}${top >= 0 ? ` · ${nameOf(doc, top)}` : ""}` : "";

  // Rounds 2 and 3: "Set 7 of 31 · 12 here · 9 good enough · 210 good enough in all" / "… · 2 cut · 143 going to the final".
  const count = (s: FunnelSet, on: (i: number) => boolean) => s.items.filter(on).length;
  const setInfo =
    setRoundNo && curSet
      ? {
          label: `Set ${curIdx + 1} of ${withItems.length}`,
          here: items.length,
          extra:
            round === 2
              ? [`${count(curSet, (i) => st.good2[i] === true)} good enough`, `${st.count2} good enough in all`]
              : [`${count(curSet, (i) => st.good2[i] === true && st.v3[i] === -1)} cut`, `${st.count3} going to the final`],
          current: curSet.key,
          onJump: jump,
          emptyTip: round === 2 ? "No likes in round 1: nothing to look at" : "Nothing good enough here: nothing to look at",
          sets: sets.map((s) => {
            const liked = count(s, (i) => st.liked1[i] === true);
            const good = count(s, (i) => st.good2[i] === true);
            return round === 2
              ? { key: s.key, name: s.name, here: liked, counts: `${liked} liked · ${good} good enough`, visited: visited.has(s.key) }
              : { key: s.key, name: s.name, here: good, counts: `${good} good enough · ${count(s, (i) => st.good2[i] === true && st.v3[i] === -1)} cut`, visited: visited.has(s.key) };
          }),
        }
      : undefined;

  const mode: WallMode = round === 2 ? "good" : round === 3 ? "keep" : "like";
  const setStarts = round === 1 || round === 4 ? items.flatMap((it, p) => (p === 0 || setOf.get(it) !== setOf.get(items[p - 1] as number) ? [p] : [])) : undefined;

  let content: ReactNode;
  if (round === 5) {
    content = <Report />;
  } else if (setRoundNo && doc.analyzed === 0 && !chunks) {
    content = (
      <div className={styles.state} data-testid="rounds-grouping">
        <div className={styles.stateTitle}>Grouping your photos…</div>
        <div className={styles.stateBody}>It takes about a minute for 1,300.</div>
        <Button size="sm" variant="secondary" onClick={() => act().setRoundsChunks(true)}>
          Use plain chunks
        </Button>
      </div>
    );
  } else if (items.length === 0) {
    content = (
      <div className={styles.state} data-testid="rounds-empty">
        <div className={styles.stateTitle}>
          {round === 1 ? "No photos in this session" : round === 2 ? "No likes to go through" : round === 3 ? "Nothing is good enough yet" : "Nothing made it to the final"}
        </div>
        <div className={styles.stateBody}>
          {round === 1 ? "" : round === 2 ? "Go back to round 1 and like some photos." : round === 3 ? "Go back to round 2 and mark some photos good enough." : "Go back to round 3: every photo was cut."}
        </div>
        {round !== 1 && (
          <Button size="sm" variant="secondary" onClick={() => goRound((round - 1) as Screen)}>
            Back to round {round - 1}
          </Button>
        )}
      </div>
    );
  } else {
    // The set's photos that aren't on screen (Round 2: not liked in round 1; Round 3: not good enough).
    const restItems = setRoundNo && curSet ? curSet.items.filter((i) => !takes(i)) : [];
    content = (
      <>
        <Wall
          key={setRoundNo ? `${round}:${curSet?.key ?? ""}` : round} // Rounds 2 and 3 have one wall per set; a like must never remount the wall
          items={items}
          doc={doc}
          marks={marks}
          starOf={starOf}
          mode={mode}
          rows={rows}
          widthScale={fit && fitL ? fitL.widthScale : 1}
          center={fit && fitL !== null}
          onVote={vote}
          onVoteMany={replica ? undefined : voteMany}
          getAnchor={getAnchor}
          onVisible={replica || setRoundNo ? undefined : onVisible}
          onSeen={round === 1 ? (p) => act().roundsSeen(p) : undefined}
          setStarts={setStarts}
          focusItem={round === 1 && funnel.seen1 > 0 ? items[Math.min(funnel.seen1, items.length - 1)] : undefined}
          onTopItemChange={setTop}
          sessionId={replica ? undefined : id}
          keysOff={confirm !== null}
          refused={refused}
          onHover={(i) => act().setHover(i)}
          onFocusItem={(i) => act().setRoundsFocus(i)}
          onZoom={(d) => act().setRoundsRows(round, rows - d)}
          onRotate={(i, d) => act().roundsRotate([i], d)}
        />
        {setRoundNo && restItems.length > 0 && (
          <button type="button" className={styles.rest} onClick={() => setRest(true)}>
            Show the rest of this set ({restItems.length})
          </button>
        )}
        {rest && <RestOfSet items={restItems} doc={doc} onClose={() => setRest(false)} />}
      </>
    );
  }

  return (
    <div className={styles.screen} data-testid="rounds-screen" data-round={round}>
      <Strip
        round={round}
        reached={funnel.reached}
        onRound={goRound}
        next={next}
        label={label}
        hover={hoverName}
        changed={finishedOnce && funnel.finished === 0 && round !== 5}
        liked={round === 4 ? st.count4 : st.count1}
        cap={round === 4 ? funnel.cap4 : funnel.cap1}
        seen={funnel.seen1}
        total={doc.items.length}
        setInfo={setInfo}
        inFinal={st.count3}
        flash={flash}
        rows={rows}
        fit={fit}
        onBigger={() => act().setRoundsRows(round, Math.ceil(rows) - 1)}
        onSmaller={() => act().setRoundsRows(round, Math.floor(rows) + 1)}
        onFit={() => act().setRoundsFit(round, !fit)}
        canUndo={funnel.events.length > 0}
        onUndo={() => act().roundsUndo()}
        onAllOnScreen={(what) => {
          act().roundsActVisible(what);
          dismissHint();
        }}
        hint={round === 1 && !hintGone && funnel.events.length < 20 ? { onDismiss: dismissHint } : null}
        main={main}
        onClose={() => act().stopRounds()}
        cap1={funnel.cap1}
        minCap1={Math.max(1, st.count1)}
        maxCap1={Math.max(1, doc.items.length)}
        target={doc.target}
        onCap1={(n) => act().setRoundsCap1(n)}
        onTarget={(n) => act().setTarget(n)}
        onDialog={(o) => act().setRoundsDialog(o)}
      />
      <div className={styles.body} ref={setBody}>
        {content}
      </div>
      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.title ?? ""}
        body={confirm?.body}
        confirmLabel={confirm?.label ?? "OK"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm;
          setConfirm(null);
          c?.run();
        }}
      />
    </div>
  );
}
