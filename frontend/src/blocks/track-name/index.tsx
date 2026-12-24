/**
 * A track's name that can be changed where it stands: double-click it (or set
 * `editing` from a menu), type, Enter. Emptied, it goes back to its own name.
 */
import { useEffect, useRef, useState } from "react";
import { rename, useLabel } from "@/lib/trackLabels";
import s from "./TrackName.module.css";

export interface TrackNameProps {
  path: string;
  /** Its name when nobody gave it one ("Vocals"). */
  own: string;
  /** Opens the field from outside; `onDone` says it closed. */
  editing?: boolean;
  onDone?(): void;
  className?: string;
}

export function TrackName({ path, own, editing = false, onDone, className }: TrackNameProps) {
  const name = useLabel(path, own);
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const on = open || editing;
  useEffect(() => {
    if (on) field.current?.select();
  }, [on]);
  const close = (save: boolean) => {
    const next = field.current?.value.trim() ?? "";
    setOpen(false);
    onDone?.();
    if (save && next !== name) void rename(path, next === own ? "" : next);
  };
  if (!on)
    return (
      <span
        className={className}
        title={`${name}${name === own ? "" : ` (${own})`}. Double-click to rename`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {name}
      </span>
    );
  return (
    <input
      ref={field}
      className={s.field}
      defaultValue={name}
      placeholder={own}
      maxLength={60}
      aria-label={`New name for ${name}`}
      autoFocus
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => close(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          e.currentTarget.value = name;
          close(false);
        }
      }}
    />
  );
}
