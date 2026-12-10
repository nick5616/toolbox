/** Pieces the arm sheet and the project sheet share: the permission-mode cards, the argv editor, the default allow list. */
import { useState } from "react";
import { TextField } from "@/components";
import { formatArgv, parseArgv } from "./argv";
import styles from "./sheets.module.css";

export type Mode = "bypassPermissions" | "acceptEdits" | "auto";

export const MODES: ReadonlyArray<{ id: Mode; name: string; line: string }> = [
  { id: "bypassPermissions", name: "Bypass", line: "Any command runs, as you" },
  { id: "acceptEdits", name: "Accept edits", line: "Edits files; only the commands below run" },
  { id: "auto", name: "Auto", line: "Claude Code decides what's safe" },
];

export const modeName = (m: string): string => MODES.find((x) => x.id === m)?.name ?? "Bypass";

/** An empty or unknown mode is the default, Bypass. */
export function normalizeMode(m: string): Mode {
  return MODES.some((x) => x.id === m) ? (m as Mode) : "bypassPermissions";
}

export function ModeCards({ value, onChange }: { value: Mode; onChange: (m: Mode) => void }) {
  return (
    <div className={styles.modes} role="radiogroup" aria-label="Permission mode">
      {MODES.map((m) => (
        <button
          key={m.id}
          type="button"
          role="radio"
          aria-checked={value === m.id}
          className={styles.mode}
          data-on={value === m.id}
          data-tone={m.id === "bypassPermissions" ? "sunstone" : m.id === "acceptEdits" ? "ichor" : "aether"}
          onClick={() => onChange(m.id)}
        >
          <span className={styles.modeName}>
            {m.name}
            {m.id === "bypassPermissions" && <span className={styles.modeDefault}>default</span>}
          </span>
          <span className={styles.modeLine}>{m.line}</span>
        </button>
      ))}
    </div>
  );
}

/** A command as one editable line plus the exact argv it becomes, as chips. */
export function ArgvEditor({ label, value, onChange, placeholder }: { label: string; value: string[]; onChange: (argv: string[]) => void; placeholder?: string }) {
  const [line, setLine] = useState(() => formatArgv(value));
  return (
    <div className={styles.argv}>
      <label className={styles.argvLabel}>
        <span>{label}</span>
        <TextField
          mono
          size="sm"
          aria-label={label}
          placeholder={placeholder ?? "not set"}
          value={line}
          onChange={(e) => {
            setLine(e.target.value);
            onChange(parseArgv(e.target.value));
          }}
        />
      </label>
      {value.length > 0 && (
        <span className={styles.chips} aria-label={`${label} as arguments`}>
          {value.map((a, i) => (
            <code key={i} className={styles.argChip}>
              {a}
            </code>
          ))}
        </span>
      )}
    </div>
  );
}

/** The allow list Accept edits starts from: the project's own commands and the read-only git and package commands. */
export function defaultAllow(test: readonly string[], build: readonly string[], lint: readonly string[], stack: readonly string[]): string[] {
  const rule = (argv: readonly string[]) => (argv.length ? `Bash(${argv.join(" ")}:*)` : "");
  const out = [rule(test), rule(build), rule(lint)].filter(Boolean);
  for (const g of ["status", "diff", "log", "show", "ls-files", "blame"]) out.push(`Bash(git ${g}:*)`);
  const s = new Set(stack.map((x) => x.toLowerCase()));
  if (s.has("go")) out.push("Bash(go list:*)", "Bash(go vet:*)");
  if (s.has("node") || s.has("npm") || s.has("typescript")) out.push("Bash(npm ls:*)");
  if (s.has("python") || s.has("uv")) out.push("Bash(uv run pytest:*)");
  if (s.has("rust") || s.has("cargo")) out.push("Bash(cargo check:*)");
  return [...new Set(out)];
}
