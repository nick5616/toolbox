import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FromLibraryButton } from "@/blocks/library-picker";
import { Badge, Button, ConfirmDialog, EmptyState, Icon, MenuButton, SegmentedControl, Spinner, TextField, toast } from "@/components";
import { FilesService, LaterService, type LaterItem } from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { useToolHandoff } from "@/lib/embed";
import { startPathsDrag } from "@/lib/fileDrag";
import type { ToolViewProps } from "@/tools";
import { Detail } from "./Detail";
import { counts, KIND_ICON, parseAddText, positionText, rangeIds, snoozePresets, snoozeText, visibleItems, whereText, type Section } from "./logic";
import { attempt, useLater } from "./useLater";
import styles from "./Later.module.css";

const SECTIONS = (c: Record<Section, number>) =>
  [
    { value: "next", label: `Up next ${c.next}`, tip: "To do and Doing" },
    { value: "snoozed", label: `Snoozed ${c.snoozed}`, tip: "Hidden until their time" },
    { value: "done", label: `Done ${c.done}`, tip: "Finished items" },
  ] as const;

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

const isUrl = (s: string) => /^https?:\/\//i.test(s);

/**
 * Later (Phase 28 Part B §B2.5): the queue of things to read, watch and try.
 * Add a link or a file, keep a note and your place, snooze what isn't for now.
 */
export default function LaterView({ moduleId }: ToolViewProps) {
  const list = useLater();
  const now = useNow(30_000);
  const [section, setSection] = useState<Section>("next");
  const [query, setQuery] = useState("");
  const [text, setText] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const anchor = useRef("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const shown = useMemo(() => visibleItems(list.items, section, query, now), [list.items, section, query, now]);
  const ids = useMemo(() => shown.map((i) => i.id), [shown]);
  const sel = useMemo(() => selected.filter((id) => ids.includes(id)), [selected, ids]);
  const one = sel.length === 1 ? list.items.find((i) => i.id === sel[0]) : undefined;
  const c = useMemo(() => counts(list.items, now), [list.items, now]);

  const added = useCallback(
    (r: { items: LaterItem[] | null; added: number } | undefined) => {
      if (!r) return;
      const items = r.items ?? [];
      list.add(items);
      const dup = items.length - r.added;
      toast({
        title: r.added > 0 ? `Added ${r.added} to Later` : "Already in Later",
        description: dup > 0 && r.added > 0 ? `${dup} ${dup === 1 ? "was" : "were"} already there` : undefined,
        tone: r.added > 0 ? "success" : "neutral",
        duration: 2000,
      });
      setSection("next");
      if (items.length === 1) setSelected([items[0]!.id]);
    },
    [list],
  );

  const addLinks = useCallback(async (urls: string[]) => added(await attempt(LaterService.AddLinks(urls))), [added]);
  const addFiles = useCallback(async (paths: string[]) => added(await attempt(LaterService.AddFiles(paths))), [added]);

  useToolHandoff(moduleId, (h) => {
    const links = h.inputs.filter(isUrl);
    const files = h.inputs.filter((p) => !isUrl(p));
    const fromText = h.text ? parseAddText(h.text.body).urls : [];
    if (links.length || fromText.length) void addLinks([...links, ...fromText]);
    if (files.length) void addFiles(files);
  });

  const submit = async () => {
    const t = text.trim();
    if (!t) return;
    const { urls, rest } = parseAddText(t);
    if (urls.length > 0) await addLinks(urls);
    else {
      const r = await attempt(LaterService.Add([{ title: rest, url: "", path: "", kind: "", note: "", project: "", snoozeUntil: 0 }]));
      added(r);
    }
    setText("");
  };

  const pickFiles = async () => {
    const picked = await attempt(FilesService.PickWith("Add files to Later", null, true));
    if (picked?.length) await addFiles(picked);
  };

  const click = (e: React.MouseEvent, id: string) => {
    if (e.shiftKey && anchor.current) setSelected(rangeIds(ids, anchor.current, id));
    else if (e.ctrlKey || e.metaKey) setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    else setSelected([id]);
    if (!e.shiftKey) anchor.current = id;
  };
  const toggle = (id: string) => {
    setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    anchor.current = id;
  };

  const setState = async (state: string) => {
    const next = await attempt(LaterService.SetState(sel, state));
    if (next) list.patch(next);
  };
  const snooze = async (until: number) => {
    const next = await attempt(LaterService.Snooze(sel, until));
    if (next) list.patch(next);
    setSelected([]);
  };
  const remove = async () => {
    setConfirmRemove(false);
    await attempt(LaterService.Remove(sel));
    list.drop(sel);
    setSelected([]);
  };
  const clearDone = async () => {
    const n = await attempt(LaterService.ClearDone());
    await list.reload();
    if (n !== undefined) toast({ title: `Removed ${n} done ${n === 1 ? "item" : "items"}`, tone: "success", duration: 2000 });
  };

  useCommands(
    [
      { id: "later.add", title: "Later: add a link or a thought", section: "Later", icon: "bookmark", run: () => inputRef.current?.focus() },
      { id: "later.add-files", title: "Later: add files…", section: "Later", icon: "plus", run: () => void pickFiles() },
    ],
    [],
  );

  const selectAll = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && (e.target as HTMLElement).tagName !== "INPUT") {
      e.preventDefault();
      setSelected(ids);
    }
    if (e.key === "Escape") setSelected([]);
  };

  return (
    <div className={styles.root} data-testid="later" onKeyDown={selectAll}>
      <div className={styles.top}>
        <form
          className={styles.addRow}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <TextField
            ref={inputRef}
            icon="bookmark"
            aria-label="Add to Later"
            placeholder="Paste a link, or write something to try later"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" variant="primary" icon="plus" disabled={!text.trim()}>
            Add
          </Button>
          <Button type="button" variant="secondary" onClick={() => void pickFiles()}>
            Files…
          </Button>
          <FromLibraryButton variant="secondary" have={list.items.map((i) => i.path).filter(Boolean)} onPick={(paths) => void addFiles(paths)} />
        </form>
        <div className={styles.bar}>
          <SegmentedControl aria-label="Show" size="sm" value={section} onChange={(s) => (setSection(s), setSelected([]))} options={SECTIONS(c)} />
          <span className={styles.grow} />
          <TextField size="sm" icon="search" aria-label="Search Later" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
          {section === "done" && c.done > 0 && (
            <Button size="sm" variant="ghost" onClick={() => void clearDone()}>
              Clear done
            </Button>
          )}
        </div>
      </div>

      <div className={styles.body}>
        <div className={styles.listWrap}>
          {sel.length > 1 && (
            <div className={styles.massBar} role="toolbar" aria-label="Selected items">
              <strong>{sel.length} selected</strong>
              <Button size="sm" variant="ghost" onClick={() => void setState("todo")}>
                To do
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void setState("doing")}>
                Doing
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void setState("done")}>
                Done
              </Button>
              <MenuButton
                size="sm"
                variant="ghost"
                icon="moon"
                label="Snooze…"
                items={() => snoozePresets(new Date()).map((p) => ({ id: p.id, label: `${p.label} (${snoozeText(p.until)})`, onSelect: () => void snooze(p.until) }))}
              />
              <Button size="sm" variant="ghost" icon="trash-2" onClick={() => setConfirmRemove(true)}>
                Remove
              </Button>
              <span className={styles.grow} />
              <Button size="sm" variant="ghost" onClick={() => setSelected(ids)}>
                Select all {ids.length}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
                Clear
              </Button>
            </div>
          )}
          {list.loading ? (
            <div className={styles.empty}>
              <Spinner label="Loading Later" />
            </div>
          ) : shown.length === 0 ? (
            <div className={styles.empty}>
              <EmptyState
                icon="bookmark"
                title={query ? "Nothing matches" : section === "next" ? "Nothing waiting" : section === "snoozed" ? "Nothing snoozed" : "Nothing done yet"}
                body={section === "next" && !query ? "Paste a link, drop a file, or Send to Later from any result. Come back when you have time." : undefined}
              />
            </div>
          ) : (
            <ul className={styles.list} aria-label="Later items" aria-multiselectable="true">
              {shown.map((it) => {
                const on = sel.includes(it.id);
                return (
                  <li
                    key={it.id}
                    className={styles.row}
                    data-selected={on}
                    data-state={it.state}
                    data-testid="later-row"
                    tabIndex={0}
                    role="option"
                    aria-selected={on}
                    draggable={it.path !== ""}
                    onDragStart={(e) => it.path && startPathsDrag(e, [it.path])}
                    onClick={(e) => click(e, it.id)}
                    onKeyDown={(e) => {
                      if (e.key === " " || e.key === "Enter") {
                        e.preventDefault();
                        if (e.key === " ") toggle(it.id);
                        else setSelected([it.id]);
                      }
                    }}
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      aria-label={`Select ${it.title}`}
                      className={styles.pick}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggle(it.id);
                      }}
                    >
                      {on && <Icon name="check" size={11} />}
                    </button>
                    <Icon name={KIND_ICON[it.kind] ?? "file"} size={15} className={styles.kind} />
                    <span className={styles.main}>
                      <span className={styles.title}>{it.title}</span>
                      <span className={styles.where}>{whereText(it)}</span>
                    </span>
                    <span className={styles.meta}>
                      {it.positionMs > 0 && it.state !== "done" && <span data-tip="Where you left off">{positionText(it.positionMs)}</span>}
                      {it.note && <Icon name="message-square" size={12} aria-label="Has a note" />}
                      {it.state === "doing" && <Badge tone="accent">Doing</Badge>}
                      {it.snoozeUntil > now && it.state !== "done" && <span>{snoozeText(it.snoozeUntil)}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {one && <Detail key={one.id} item={one} list={list} />}
      </div>
      <ConfirmDialog
        open={confirmRemove}
        title={`Remove ${sel.length} items from Later?`}
        body="Files and saved copies stay in your Library."
        confirmLabel="Remove"
        tone="danger"
        onCancel={() => setConfirmRemove(false)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
