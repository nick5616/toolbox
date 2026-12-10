import { useCallback, useEffect, useRef, useState } from "react";
import { TextArea } from "@/components/TextArea";
import { toast } from "@/components/toast";
import { Icon } from "@/components/Icon";
import { FoundryService, type FoundryItem, type FoundryManualTest } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useThumbState } from "@/lib/thumbs";
import { useDisplayPath } from "@/lib/displayPath";
import { useFoundry } from "@/foundry/state";
import { imageToPngBase64, pastedImage, resultOf, roundChip, type CheckResult } from "./checksLogic";
import { Chip, type Tone } from "./kit";
import styles from "./checks.module.css";

const NOTE_SAVE_MS = 600;

const RESULT_LABEL: Record<CheckResult, string> = { untested: "Not tried", works: "Works", broken: "Doesn't work", skipped: "Skipped" };
const RESULT_TONE: Record<CheckResult, Tone> = { untested: "plain", works: "verdigris", broken: "ember", skipped: "pearl" };

function Shot({ path, label }: { path: string; label: string }) {
  const display = useDisplayPath();
  const t = useThumbState(path, 240);
  return (
    <figure className={styles.shot} title={display(path)}>
      {t.status === "ok" ? <img src={t.src} alt={label} /> : <span className={styles.shotGhost}>{t.status === "loading" ? "Loading…" : "Can't show it"}</span>}
    </figure>
  );
}

export interface ChecksCardProps {
  item: FoundryItem;
  card: FoundryManualTest;
  /** Only at the your-check gate. */
  editable: boolean;
}

/** One manual test: title, numbered steps, expected result, Works / Doesn't / Skip, a note and pasted shots. */
export function ChecksCard({ item, card, editable }: ChecksCardProps) {
  const result = resultOf(card);
  const [note, setNote] = useState(card.note);
  const [busy, setBusy] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef({ result, note });
  latest.current = { result, note };

  useEffect(() => {
    if (!dirty.current) setNote(card.note);
  }, [card.note]);

  const save = useCallback(
    async (next: CheckResult, text: string) => {
      try {
        const it = await FoundryService.MarkCheck(item.id, card.id, next, text);
        useFoundry.getState().putItem(it);
      } catch (e) {
        toast({ title: "Couldn't save that", description: toAppError(e).message, tone: "danger" });
      }
    },
    [item.id, card.id],
  );

  // A note typed just before leaving is still saved.
  useEffect(
    () => () => {
      if (timer.current !== undefined) {
        window.clearTimeout(timer.current);
        void save(latest.current.result, latest.current.note);
      }
    },
    [save],
  );

  const mark = (next: CheckResult) => {
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
    dirty.current = false;
    // Pressing the lit button again takes the mark back.
    const target = next === result ? "untested" : next;
    void save(target, note);
    if (target === "broken") noteRef.current?.focus();
  };

  const onNote = (text: string) => {
    setNote(text);
    dirty.current = true;
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      dirty.current = false;
      void save(latest.current.result, latest.current.note);
    }, NOTE_SAVE_MS);
  };

  const flushNote = () => {
    if (timer.current === undefined) return;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    dirty.current = false;
    void save(latest.current.result, latest.current.note);
  };

  const onPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const file = pastedImage(e.clipboardData);
    if (!file) return; // plain text pastes as usual
    e.preventDefault();
    setBusy(true);
    try {
      const png = await imageToPngBase64(file);
      const it = await FoundryService.AttachShot(item.id, card.id, png);
      useFoundry.getState().putItem(it);
    } catch (err) {
      toast({ title: "Couldn't attach the picture", description: toAppError(err).message, tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const steps = card.steps ?? [];
  const shots = card.shots ?? [];
  const round = roundChip(card, item.round);
  const showNote = editable || card.note !== "";

  return (
    <li className={styles.card} data-result={result} aria-label={`${card.id} ${card.title}`}>
      <header className={styles.cardHead}>
        <span className={styles.cardId}>{card.id}</span>
        <h3 className={styles.cardTitle}>{card.title}</h3>
        {round && (
          <Chip tone="pearl" title="You gave this result in an earlier round; the rework didn't touch this card">
            {round}
          </Chip>
        )}
        {!editable && <Chip tone={RESULT_TONE[result]}>{RESULT_LABEL[result]}</Chip>}
      </header>
      {steps.length > 0 && (
        <ol className={styles.steps}>
          {steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      )}
      {card.expected && (
        <p className={styles.expected}>
          <span className={styles.expectedLabel}>Expected</span> {card.expected}
        </p>
      )}
      {editable && (
        <div className={styles.marks} role="group" aria-label={`Result of ${card.id}`}>
          <button type="button" className={styles.mark} data-tone="verdigris" aria-pressed={result === "works"} onClick={() => mark("works")}>
            <Icon name="check" size={14} /> Works
          </button>
          <button type="button" className={styles.mark} data-tone="ember" aria-pressed={result === "broken"} onClick={() => mark("broken")}>
            <Icon name="x" size={14} /> Doesn't
          </button>
          <button type="button" className={styles.mark} data-tone="pearl" aria-pressed={result === "skipped"} onClick={() => mark("skipped")}>
            <Icon name="circle-minus" size={14} /> Skip
          </button>
        </div>
      )}
      {showNote &&
        (editable ? (
          <TextArea
            ref={noteRef}
            minRows={1}
            maxRows={6}
            aria-label={`Note for ${card.id}`}
            placeholder={result === "broken" ? "What went wrong? Paste a screenshot here if it helps." : "Note (optional). Paste a screenshot to attach it."}
            value={note}
            disabled={busy}
            onChange={(e) => onNote(e.target.value)}
            onBlur={flushNote}
            onPaste={(e) => void onPaste(e)}
          />
        ) : (
          <p className={styles.noteText}>{card.note}</p>
        ))}
      {shots.length > 0 && (
        <div className={styles.shots} aria-label={`Screenshots for ${card.id}`}>
          {shots.map((p, i) => (
            <Shot key={p} path={p} label={`Screenshot ${i + 1} for ${card.id}`} />
          ))}
        </div>
      )}
      {busy && <p className={styles.hint}>Attaching the picture…</p>}
    </li>
  );
}
