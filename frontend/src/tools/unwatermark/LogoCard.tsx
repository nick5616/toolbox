import { useState } from "react";
import { Badge, Button, TextField, cx } from "@/components";
import type { UnwatermarkEstimateResult } from "@/lib/api";
import { FEW_PICTURES, qualityWord } from "./options";
import styles from "./LogoCard.module.css";

export interface LogoCardProps {
  est: UnwatermarkEstimateResult;
  /** Logo drawing mode is on. */
  drawing: boolean;
  /** The logo is already saved under this name. */
  savedName: string;
  onDraw: () => void;
  onPaint: () => void;
  onSave: (name: string) => Promise<void> | void;
  onUse: () => void;
}

/** The isolated logo on a checkerboard, how sure the estimate is, and what to do next. */
export function LogoCard({ est, drawing, savedName, onDraw, onPaint, onSave, onUse }: LogoCardProps) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const wm = est.watermark;
  const word = qualityWord(wm.quality, est.found);
  const tone = word === "Clear" ? "ok" : word === "Faint" ? "warn" : "danger";
  const trimmed = name.trim();

  const save = async () => {
    if (trimmed === "") return;
    await onSave(trimmed);
    setNaming(false);
  };

  return (
    <aside className={styles.card} aria-label="The logo found">
      <header className={styles.head}>
        <span className={styles.title}>Logo</span>
        <Badge tone={tone} tip="How sure Toolbox is that this is the logo on your pictures">
          {word}
        </Badge>
      </header>
      <div className={styles.checker} data-testid="logo-checker">
        {wm.logo ? <img src={wm.logo} alt="The logo, isolated" className={styles.logo} /> : <span className={styles.none}>No logo</span>}
      </div>
      <p className={styles.line}>
        {est.sampled > 0 ? `Found in ${est.aligned} of ${est.sampled} pictures` : ""}
        {est.sampled > 0 && est.sampled < FEW_PICTURES ? ". More pictures give a cleaner logo" : ""}
      </p>
      {est.message && <p className={cx(styles.line, !est.found && styles.warn)}>{est.message}</p>}
      <div className={styles.buttons}>
        <Button size="sm" variant={drawing ? "primary" : "secondary"} icon="pencil" aria-pressed={drawing} data-tip="Drag a rectangle around the logo on the picture" onClick={onDraw}>
          Draw the box
        </Button>
        <Button size="sm" variant="secondary" icon="brush" data-tip="Paint over the logo on this picture when it can't be found" onClick={onPaint}>
          Paint over it
        </Button>
      </div>
      {naming ? (
        <div className={styles.save}>
          <TextField
            aria-label="Logo name"
            placeholder="e.g. Studio proofs"
            value={name}
            maxLength={80}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
              if (e.key === "Escape") setNaming(false);
            }}
          />
          <Button size="sm" variant="primary" disabled={trimmed === ""} onClick={() => void save()}>
            Save
          </Button>
        </div>
      ) : (
        <div className={styles.buttons}>
          <Button size="sm" variant="ghost" icon="save" disabled={savedName !== ""} data-tip={savedName ? `Saved as ${savedName}` : "Keep this logo to reuse on the next batch"} onClick={() => setNaming(true)}>
            {savedName ? `Saved: ${savedName}` : "Save logo…"}
          </Button>
          <Button size="sm" variant="primary" disabled={!est.found && !wm.fromMask} data-tip="Go on to taking it out" onClick={onUse}>
            Use this logo
          </Button>
        </div>
      )}
    </aside>
  );
}
