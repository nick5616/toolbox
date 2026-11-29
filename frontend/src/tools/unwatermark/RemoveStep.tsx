import { useEffect, useMemo, useState } from "react";
import { Banner, Button, CompareSlider, SegmentedControl, Slider, Spinner, Switch, cx } from "@/components";
import { UnwatermarkService, type UnwatermarkOptions, type UnwatermarkPreviewResult } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { basename, useThumb } from "@/tools/_kit/image/common";
import { METHOD_OPTIONS, STRENGTH_RANGE, scoreText, spreadSamples } from "./options";
import styles from "./RemoveStep.module.css";

const DELAY_MS = 450;

export interface LogoSummary {
  name: string;
  preview: string;
}

export interface RemoveStepProps {
  paths: readonly string[];
  /** Options including the chosen logo. */
  opts: UnwatermarkOptions;
  onChange: (patch: Partial<UnwatermarkOptions>) => void;
  logo: LogoSummary | null;
  /** Solid parts can be filled (the Image pack is installed). */
  fillReady: boolean;
  onChangeLogo: () => void;
}

function Sample({ path, on, onPick }: { path: string; on: boolean; onPick: () => void }) {
  const t = useThumb(path, 96);
  return (
    <button type="button" className={cx(styles.sample, on && styles.on)} aria-pressed={on} aria-label={`Sample ${basename(path)}`} data-tip={basename(path)} onClick={onPick}>
      {t.status === "ok" ? <img src={t.src} alt="" /> : <span className={styles.thumbNone} />}
    </button>
  );
}

type Shown = { key: string; r: UnwatermarkPreviewResult } | { key: string; error: string };

/** Method, strength and clean edges, with a before/after slider on up to six of the batch's pictures. */
export function RemoveStep({ paths, opts, onChange, logo, fillReady, onChangeLogo }: RemoveStepProps) {
  const samples = useMemo(() => spreadSamples(paths), [paths]);
  const [picked, setPicked] = useState("");
  const sample = samples.includes(picked) ? picked : (samples[0] ?? "");
  const [shown, setShown] = useState<Shown | null>(null);
  const [aspect, setAspect] = useState(3 / 2);

  const key = JSON.stringify([sample, opts.watermark, opts.method, opts.strength, opts.cleanEdges, opts.solid]);
  const hasLogo = opts.watermark.id !== "" || opts.watermark.tempId !== "";
  useEffect(() => {
    if (!sample || !hasLogo) return;
    let cancelled = false;
    const t = setTimeout(() => {
      UnwatermarkService.Preview(sample, opts)
        .then((r) => !cancelled && setShown({ key, r }))
        .catch((e: unknown) => !cancelled && setShown({ key, error: toAppError(e).message }));
    }, DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // `key` covers the sample and every option that changes the picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, hasLogo]);

  const fresh = shown !== null && shown.key === key;
  const result = shown && "r" in shown ? shown.r : null;
  const error = fresh && shown && "error" in shown ? shown.error : "";
  useEffect(() => {
    if (!result?.before) return;
    const img = new Image();
    img.onload = () => img.naturalWidth > 0 && img.naturalHeight > 0 && setAspect(img.naturalWidth / img.naturalHeight);
    img.src = result.before;
  }, [result?.before]);

  const score = result ? scoreText(result.score) : "";
  return (
    <div className={styles.root}>
      <div className={styles.logoLine}>
        {logo ? (
          <>
            <span className={styles.thumb}>{logo.preview ? <img src={logo.preview} alt="" /> : null}</span>
            <span className={styles.logoName} data-tip="The logo that will be taken out">
              {logo.name}
            </span>
          </>
        ) : (
          <span className={styles.muted}>No logo chosen yet.</span>
        )}
        <Button size="sm" variant="ghost" onClick={onChangeLogo}>
          {logo ? "Change logo" : "Find the logo"}
        </Button>
      </div>

      <div className={styles.row}>
        <span className={styles.label} data-tip="How the logo is taken out">
          Method
        </span>
        <SegmentedControl aria-label="Method" value={opts.method} onChange={(method) => onChange({ method })} options={METHOD_OPTIONS} />
      </div>
      <div className={styles.row}>
        <span className={styles.label} data-tip="How much of the logo to take out. Raise it if some is left, lower it if the area looks too bright or dark">
          Strength
        </span>
        <Slider aria-label="Strength" value={opts.strength} min={STRENGTH_RANGE.min} max={STRENGTH_RANGE.max} step={STRENGTH_RANGE.step} onChange={(strength) => onChange({ strength })} format={(v) => v.toFixed(2)} />
      </div>
      <Switch checked={opts.cleanEdges} onChange={(cleanEdges) => onChange({ cleanEdges })} label="Clean edges" tip="Tidy the outline of the logo where a little is left" />

      {!fillReady && (
        <p className={styles.note} role="status">
          Solid parts of a logo will be un-blended only. Install the Image pack to fill them.
        </p>
      )}

      {samples.length > 0 && hasLogo && (
        <div className={styles.compare}>
          <div className={styles.compareHead}>
            <span className={styles.label}>Before and after</span>
            {score && <span className={styles.score}>{score}</span>}
            {result && !result.found && <span className={styles.warn}>The logo wasn't found on this picture</span>}
          </div>
          {result && result.before && result.after ? (
            <div className={styles.slider}>
              <CompareSlider before={result.before} after={result.after} beforeLabel="Before" afterLabel="After" aspect={aspect} aria-label="Before and after" />
            </div>
          ) : (
            <div className={styles.waiting} role="status">
              {error ? "" : <><Spinner /> Making the preview…</>}
            </div>
          )}
          {error && <Banner tone="danger">{error}</Banner>}
          <div className={styles.strip} role="group" aria-label="Sample pictures">
            {samples.map((p) => (
              <Sample key={p} path={p} on={p === sample} onPick={() => setPicked(p)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
