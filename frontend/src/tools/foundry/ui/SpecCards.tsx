/** A spec's acceptance criteria (chips) and manual tests (cards), SPEC §9.1. Pins use anchors A<n> / M<n>. */
import type { ReactNode } from "react";
import { IconButton } from "@/components";
import type { FoundryCriterion } from "@/lib/api";
import type { NSpec } from "./specDraft";
import { Chip, Tablet } from "./kit";
import styles from "./SpecTab.module.css";

interface CommonProps {
  /** Show pins (the spec can be reviewed). */
  canPin: boolean;
  onPin: (anchor: string, quote: string) => void;
  pinned: ReadonlySet<string>;
  /** Notes (and the note box) for an anchor. */
  notesAt: (anchor: string) => ReactNode;
}

export function CriteriaList({ items, canPin, onPin, pinned, notesAt }: CommonProps & { items: readonly FoundryCriterion[] }) {
  if (items.length === 0) return null;
  return (
    <section className={styles.block} aria-label="Acceptance criteria">
      <h3 className={styles.blockTitle}>Acceptance criteria</h3>
      <ul className={styles.criteria}>
        {items.map((c) => (
          <li key={c.id} className={styles.criterion} data-anchor={c.id} data-pinned={pinned.has(c.id) ? "true" : undefined}>
            <span className={styles.criterionRow}>
              <Chip tone="ichor">{c.id}</Chip>
              <span className={styles.criterionText}>{c.text}</span>
              {c.automated && (
                <Chip tone="verdigris" title="A test proves this one">
                  automated
                </Chip>
              )}
              {canPin && <IconButton size="sm" variant="ghost" icon="pin" label={`Pin a note to ${c.id}`} onClick={() => onPin(c.id, c.text.slice(0, 200))} />}
            </span>
            {notesAt(c.id)}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ManualTests({ items, canPin, onPin, pinned, notesAt }: CommonProps & { items: NSpec["manualTests"] }) {
  if (items.length === 0) return null;
  return (
    <section className={styles.block} aria-label="Manual tests">
      <h3 className={styles.blockTitle}>Manual tests</h3>
      <div className={styles.cards}>
        {items.map((t) => (
          <div key={t.id} data-anchor={t.id} data-pinned={pinned.has(t.id) ? "true" : undefined}>
            <Tablet
              tone="aether"
              title={
                <>
                  <Chip tone="aether">{t.id}</Chip> {t.title}
                </>
              }
              actions={canPin ? <IconButton size="sm" variant="ghost" icon="pin" label={`Pin a note to ${t.id}`} onClick={() => onPin(t.id, `${t.title}`.slice(0, 200))} /> : undefined}
            >
              {t.steps.length > 0 && (
                <ol className={styles.steps}>
                  {t.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              )}
              {t.expected && (
                <p className={styles.expected}>
                  <strong>Expected:</strong> {t.expected}
                </p>
              )}
            </Tablet>
            {notesAt(t.id)}
          </div>
        ))}
      </div>
    </section>
  );
}
