import s from "./Overprint.module.css";

/** A printer's registration mark, for the corners of the empty sheet. */
export function Mark({ at }: { at: "tl" | "tr" | "bl" | "br" }) {
  return (
    <svg className={s.mark} style={{ top: at[0] === "t" ? 8 : undefined, bottom: at[0] === "b" ? 8 : undefined, left: at[1] === "l" ? 8 : undefined, right: at[1] === "r" ? 8 : undefined }} viewBox="0 0 22 22" fill="none" stroke="currentColor" aria-hidden>
      <circle cx="11" cy="11" r="6" />
      <path d="M11 0v22M0 11h22" />
    </svg>
  );
}
