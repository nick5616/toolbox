import { TextField } from "@/components";
import { PATTERN_TOKENS, expandPattern, patternProblem } from "./options";
import styles from "./PatternField.module.css";

const SAMPLE = { sheet: "Proofs", page: 3, row: 2, col: 4, n: 58, caption: "DSC09967.ARW" };

export interface PatternFieldProps {
  value: string;
  onChange: (v: string) => void;
  /** Sample values for the live example (defaults to a made-up sheet). */
  sample?: Partial<typeof SAMPLE>;
  "aria-label"?: string;
  /** Pipeline steps: every {variable} is allowed. */
  lenient?: boolean;
}

/** The naming pattern with one-click token chips and a live example of a result. */
export function PatternField({ value, onChange, sample, lenient = false, "aria-label": label = "File name pattern" }: PatternFieldProps) {
  const problem = patternProblem(value, lenient);
  const example = problem === "" ? expandPattern(value, { ...SAMPLE, ...sample }) : "";
  return (
    <div className={styles.root}>
      <TextField aria-label={label} mono value={value} maxLength={200} invalid={problem !== ""} placeholder="{sheet} p{page} {n}" onChange={(e) => onChange(e.target.value)} />
      <div className={styles.chips} role="group" aria-label="Insert a token">
        {PATTERN_TOKENS.map((t) => (
          <button key={t} type="button" className={styles.chip} data-tip={`Add ${t} to the pattern`} onClick={() => onChange(`${value}${t}`)}>
            {t}
          </button>
        ))}
      </div>
      {problem ? (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      ) : (
        <p className={styles.example} data-testid="pattern-example">
          e.g. <span className={styles.mono}>{example}</span>
        </p>
      )}
    </div>
  );
}
