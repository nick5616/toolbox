/** A play button for one file or one stretch of it, right where it is listed. */
import { Icon } from "@/components";
import { hear, useHearing } from "../hear";
import s from "./Hear.module.css";

export interface HearButtonProps {
  path: string;
  /** Seconds into the file, and how long. Not said = the whole file. */
  from?: number;
  sec?: number;
  /** What will be heard, for the button's name: "Vocals, Misery Business". */
  what: string;
  /** Words beside the icon. */
  children?: React.ReactNode;
}

export function HearButton({ path, from = 0, sec = 0, what, children }: HearButtonProps) {
  const key = `${path}@${from.toFixed(2)}+${sec.toFixed(2)}`;
  const on = useHearing((x) => x.key === key);
  const loading = useHearing((x) => x.key === key && x.loading);
  return (
    <button type="button" className={s.hear} data-on={on} data-words={!!children} aria-pressed={on} aria-label={`${on ? "Stop" : "Hear"} ${what}`} data-tip={`${on ? "Stop" : "Hear"} ${what}`} onClick={() => void hear(key, path, from, sec)}>
      {loading ? <span className={s.spin} aria-hidden /> : <Icon name={on ? "square" : "play"} size={11} />}
      {children}
    </button>
  );
}
