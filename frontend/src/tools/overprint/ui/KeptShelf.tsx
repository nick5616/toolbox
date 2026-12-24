/** Settings she named: tap one to use it, name what is on now, rename, update or take off. */
import { useEffect, useState } from "react";
import { Icon } from "@/components";
import { keep, loadKept, unkeep, useKept, type Kept } from "../kept";
import s from "./KeptShelf.module.css";

interface Props {
  kind: Kept["kind"];
  /** Which twist, for a "twist". */
  twist?: string;
  /** What would be saved now (null = nothing is on). */
  now: Pick<Kept, "twists" | "sauce" | "brilliance"> | null;
  isOn(k: Kept): boolean;
  use(k: Kept): void;
  save: string;
  label: string;
}

/** A name being typed: Enter keeps it, Escape doesn't. */
function Naming({ start, label, done }: { start: string; label: string; done(name: string | null): void }) {
  const [name, setName] = useState(start);
  return (
    <form
      className={s.naming}
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) done(name);
      }}
    >
      <input
        autoFocus
        value={name}
        maxLength={40}
        aria-label={label}
        placeholder="Name it"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") done(null);
        }}
      />
      <button type="submit" disabled={!name.trim()}>
        Save
      </button>
      <button type="button" aria-label="Never mind" onClick={() => done(null)}>
        ✕
      </button>
    </form>
  );
}

export function KeptShelf({ kind, twist, now, isOn, use, save, label }: Props) {
  const list = useKept((x) => x.list).filter((k) => k.kind === kind && (kind !== "twist" || k.twists?.[0]?.id === twist));
  const [naming, setNaming] = useState(false);
  const [open, setOpen] = useState("");
  const [renaming, setRenaming] = useState("");
  useEffect(() => void loadKept(), []);
  const chosen = list.find((k) => k.id === open);
  if (!list.length && !now) return null;
  return (
    <div className={s.shelf} role="group" aria-label={label}>
      {list.map((k) =>
        renaming === k.id ? (
          <Naming
            key={k.id}
            start={k.name}
            label={`New name for ${k.name}`}
            done={(name) => {
              setRenaming("");
              if (name) void keep({ ...k, name });
            }}
          />
        ) : (
          <span key={k.id} className={s.chip} data-on={isOn(k)}>
            <button type="button" aria-pressed={isOn(k)} title={`Use ${k.name}`} onClick={() => use(k)}>
              {k.name}
            </button>
            <button type="button" aria-label={`More for ${k.name}`} aria-expanded={open === k.id} onClick={() => setOpen(open === k.id ? "" : k.id)}>
              ⋯
            </button>
          </span>
        ),
      )}
      {naming ? (
        <Naming
          start=""
          label="A name for it"
          done={(name) => {
            setNaming(false);
            if (name && now) void keep({ name, kind, ...now });
          }}
        />
      ) : (
        <button type="button" className={s.save} disabled={!now} onClick={() => setNaming(true)}>
          <Icon name="bookmark-plus" size={12} /> {save}
        </button>
      )}
      {chosen && (
        <div className={s.more} role="group" aria-label={chosen.name}>
          <button
            type="button"
            onClick={() => {
              setRenaming(chosen.id);
              setOpen("");
            }}
          >
            Rename
          </button>
          <button
            type="button"
            disabled={!now || isOn(chosen)}
            onClick={() => {
              if (now) void keep({ id: chosen.id, name: chosen.name, kind, ...now });
              setOpen("");
            }}
          >
            Make it what’s on now
          </button>
          <button
            type="button"
            onClick={() => {
              void unkeep(chosen);
              setOpen("");
            }}
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
