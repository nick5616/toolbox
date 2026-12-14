import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Badge, Button, EmptyState, Kbd, SegmentedControl, Switch, TextField, toast } from "@/components";
import { ToolHeader } from "@/components/ToolHeader";
import { InboxCaptureKind, InboxLinkAction, InboxService, SettingsService, type InboxItem } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useToolHandoff } from "@/lib/embed";
import { acceleratorToCombo } from "@/lib/platform";
import { useSettings } from "@/state/settings";
import type { ToolViewProps } from "@/tools";
import { CaptureBox } from "./CaptureBox";
import { ItemDetail } from "./ItemDetail";
import { InboxRow } from "./InboxRow";
import {
  DESTS,
  EMPTY_SELECTION,
  asSuggestion,
  clickSelect,
  destForKey,
  destKindOf,
  paintSelect,
  prune,
  rangeIds,
  type Dest,
  type Selection,
} from "./model";
import { useInboxList } from "./useInboxList";
import { MicBadge, VoiceBar } from "./voice/VoiceBar";
import { useVoiceMemo } from "./voice/useVoiceMemo";
import styles from "./InboxView.module.css";

const SUGGEST_KEY = "inbox.suggest";
const MAX_SUGGEST = 8;

type Scope = "open" | "all";

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

function fail(title: string, e: unknown) {
  toast({ title, description: toAppError(e).message, tone: "danger" });
}

/**
 * Inbox (Phase 28 Part B §B2.1): capture first, sort later. A dense list,
 * newest first, with mass triage: select many (click, Shift-range, Ctrl,
 * drag), then To note / To project / Later / To board / Discard (keys 1 to 5),
 * or let the local model suggest a destination and press Tab to accept.
 */
export default function InboxView({ moduleId }: ToolViewProps) {
  const [scope, setScope] = useState<Scope>("open");
  const list = useInboxList(scope === "open");
  const { items } = list;
  const now = useNow(60_000);
  const voice = useVoiceMemo();
  const hotkey = useSettings((s) => s.settings.hotkeys?.capture ?? "");

  const [sel, setSel] = useState<Selection>(EMPTY_SELECTION);
  const [projectAsk, setProjectAsk] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [newNote, setNewNote] = useState(false);
  const [suggest, setSuggest] = useState(false);
  const [suggestions, setSuggestions] = useState<Record<string, string>>({});
  const selRef = useRef(sel);
  selRef.current = sel;
  const drag = useRef<{ from: string; additive: boolean; base: ReadonlySet<string> } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const order = useMemo(() => items.map((i) => i.id), [items]);
  const openCount = useMemo(() => items.filter((i) => i.doneAt === 0).length, [items]);
  const selected = useMemo(() => items.filter((i) => sel.ids.has(i.id) && i.doneAt === 0), [items, sel]);

  // The selection never keeps ids that left the list.
  useEffect(() => setSel((s) => prune(s, order)), [order]);

  // Remember the suggestion switch.
  useEffect(() => {
    let live = true;
    SettingsService.ModuleState(SUGGEST_KEY).then(
      (v) => live && setSuggest(v === "1"),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  const toggleSuggest = (on: boolean) => {
    setSuggest(on);
    void SettingsService.SetModuleState(SUGGEST_KEY, on ? "1" : "").catch(() => undefined);
  };

  // Ask the model about the selected items (one at a time, only when switched on).
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!suggest) return;
    const todo = selected.filter((i) => !asked.current.has(i.id)).slice(0, MAX_SUGGEST);
    if (todo.length === 0) return;
    let live = true;
    void (async () => {
      for (const it of todo) {
        asked.current.add(it.id);
        try {
          const s = await InboxService.Suggest(it.id);
          if (!live) return;
          if (s) setSuggestions((m) => ({ ...m, [it.id]: s }));
        } catch {
          /* suggestions are optional */
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [suggest, selected]);

  // Files and links dropped on the tool, or sent to it.
  useToolHandoff(moduleId, (h) => {
    const links = h.inputs.filter((p) => /^https?:\/\//i.test(p));
    const files = h.inputs.filter((p) => !/^https?:\/\//i.test(p));
    void (async () => {
      try {
        if (files.length > 0) {
          await InboxService.Capture({ kind: InboxCaptureKind.CaptureFiles, text: "", url: "", action: InboxLinkAction.$zero, files, project: "", source: "window" });
        }
        for (const url of links) {
          await InboxService.Capture({ kind: InboxCaptureKind.CaptureLink, text: "", url, action: InboxLinkAction.LinkSave, files: [], project: "", source: "window" });
        }
        if (h.text?.body) {
          await InboxService.Capture({ kind: InboxCaptureKind.CaptureText, text: h.text.body, url: "", action: InboxLinkAction.$zero, files: [], project: "", source: "window" });
        }
      } catch (e) {
        fail("Couldn't add that to the Inbox", e);
      }
    })();
  });

  // ── selection ──────────────────────────────────────────────────────────────
  const onRowDown = useCallback(
    (e: MouseEvent, id: string) => {
      if (e.button !== 0) return;
      const additive = e.ctrlKey || e.metaKey;
      const cur = selRef.current;
      drag.current = e.shiftKey ? null : { from: id, additive, base: cur.ids };
      setSel(clickSelect(cur, order, id, { shift: e.shiftKey, ctrl: additive }));
      listRef.current?.focus({ preventScroll: true });
    },
    [order],
  );
  const onRowEnter = useCallback(
    (id: string) => {
      const d = drag.current;
      if (!d) return;
      setSel(paintSelect(d.base, order, d.from, id, d.additive));
    },
    [order],
  );
  useEffect(() => {
    const end = () => {
      drag.current = null;
    };
    window.addEventListener("mouseup", end);
    return () => window.removeEventListener("mouseup", end);
  }, []);

  // ── triage ─────────────────────────────────────────────────────────────────
  const route = useCallback(
    async (dest: Dest, targets: InboxItem[], project?: string) => {
      const ids = targets.map((t) => t.id);
      if (ids.length === 0) return;
      try {
        if (dest === "discard") {
          await InboxService.Discard(ids);
          toast({ title: ids.length === 1 ? "Set aside" : `Set ${ids.length} items aside`, tone: "neutral" });
        } else {
          const res = await InboxService.Route(ids, { kind: destKindOf(dest), newNote, project: project ?? "", board: "" });
          const where = { note: res.note ? `the note ${res.note.replace(/\.md$/, "")}` : "your note", project: `${project ?? ""}`, later: "Later", board: res.board ? `the board ${res.board}` : "a board" }[dest];
          toast({ title: `${res.routed} sent to ${where}`, tone: "success" });
        }
        setSel(EMPTY_SELECTION);
        setProjectAsk(false);
        list.reload();
      } catch (e) {
        fail("Couldn't sort those", e);
      }
    },
    [newNote, list],
  );

  const choose = useCallback(
    (dest: Dest) => {
      if (selected.length === 0) return;
      if (dest === "project") {
        const first = selected.find((s) => s.project)?.project ?? "";
        setProjectName((p) => p || first);
        setProjectAsk(true);
        return;
      }
      void route(dest, selected);
    },
    [selected, route],
  );

  const acceptSuggestions = useCallback(() => {
    const groups = new Map<Exclude<Dest, "discard">, InboxItem[]>();
    for (const it of selected) {
      const s = asSuggestion(suggestions[it.id] ?? "");
      if (!s || s === "project") continue; // a project needs a name: the person says it
      groups.set(s, [...(groups.get(s) ?? []), it]);
    }
    for (const [dest, targets] of groups) void route(dest, targets);
  }, [selected, suggestions, route]);
  const hasAcceptable = selected.some((it) => {
    const s = asSuggestion(suggestions[it.id] ?? "");
    return s !== "" && s !== "project";
  });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSel({ ids: new Set(items.filter((i) => i.doneAt === 0).map((i) => i.id)), anchor: order[0] ?? "" });
      }
      return;
    }
    const d = destForKey(e.key);
    if (d) {
      e.preventDefault();
      choose(d.dest);
    } else if (e.key === "Delete") {
      e.preventDefault();
      choose("discard");
    } else if (e.key === "Tab" && !e.shiftKey && suggest && hasAcceptable) {
      e.preventDefault();
      acceptSuggestions();
    } else if (e.key === "Escape") {
      setSel(EMPTY_SELECTION);
      setProjectAsk(false);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      const last = [...sel.ids].pop();
      const cur = order.indexOf(e.shiftKey && sel.anchor ? (last ?? sel.anchor) : (last ?? ""));
      const next = order[Math.max(0, Math.min(order.length - 1, (cur < 0 ? (step > 0 ? -1 : order.length) : cur) + step))];
      if (next === undefined) return;
      if (e.shiftKey && sel.anchor) setSel({ ids: new Set(rangeIds(order, sel.anchor, next)), anchor: sel.anchor });
      else setSel({ ids: new Set([next]), anchor: next });
    }
  };

  const hotkeyCombo = hotkey ? acceleratorToCombo(hotkey) : "";
  const single = selected.length === 1 ? selected[0] : undefined;
  const empty = !list.loading && items.length === 0;

  return (
    <div className={styles.root}>
      <ToolHeader className={styles.header} aria-label="Inbox">
        <span className={styles.count} role="status">
          {openCount === 0 ? "Nothing to sort" : `${openCount} to sort`}
        </span>
        {voice.micOn ? <MicBadge /> : null}
        <span className={styles.spacer} />
        <Switch
          checked={suggest}
          label="Suggest"
          tip="Ask the local model where each selected item could go (it runs on this computer; the first answer may take a moment). Press Tab to accept"
          onChange={toggleSuggest}
        />
        <SegmentedControl
          aria-label="Show"
          size="sm"
          value={scope}
          options={[
            { value: "open", label: "To sort", tip: "Only items you haven't sorted yet" },
            { value: "all", label: "All", tip: "Everything captured, sorted items too" },
          ]}
          onChange={setScope}
        />
        <Button
          size="sm"
          variant="secondary"
          icon="mic"
          collapsible
          disabled={voice.phase !== "idle"}
          data-tip="Record a voice memo. The microphone is on only while you record; the memo is kept only if you press Save"
          onClick={() => void voice.start()}
        >
          Record
        </Button>
      </ToolHeader>

      <div className={styles.capture}>
        <CaptureBox source="window" files autoFocus={false} onSaved={() => list.reload()} />
      </div>
      <VoiceBar voice={voice} onSaved={() => list.reload()} />

      {list.error ? (
        <p className={styles.error} role="alert">
          {list.error}
        </p>
      ) : null}

      {empty ? (
        <EmptyState
          className={styles.empty}
          icon="inbox"
          title={scope === "open" ? "Nothing waiting to be sorted" : "The Inbox is empty"}
          body={
            <>
              Jot something above, drop files here
              {hotkeyCombo ? (
                <>
                  , or press <Kbd combo={hotkeyCombo} /> from anywhere
                </>
              ) : null}
              .
            </>
          }
        />
      ) : (
        <div
          ref={listRef}
          className={styles.list}
          role="listbox"
          aria-multiselectable="true"
          aria-label="Inbox items"
          tabIndex={0}
          onKeyDown={onKeyDown}
        >
          {items.map((it) => (
            <InboxRow
              key={it.id}
              item={it}
              now={now}
              selected={sel.ids.has(it.id)}
              suggestion={suggest ? asSuggestion(suggestions[it.id] ?? "") : ""}
              onDown={onRowDown}
              onEnter={onRowEnter}
            />
          ))}
        </div>
      )}

      {single ? <ItemDetail key={single.id} item={single} voiceReady={voice.phase === "idle"} /> : null}

      {selected.length > 0 ? (
        <div className={styles.triage} role="toolbar" aria-label="Sort the selected items">
          <Badge tone="accent" mono>
            {selected.length} selected
          </Badge>
          {projectAsk ? (
            <form
              className={styles.projectAsk}
              onSubmit={(e) => {
                e.preventDefault();
                if (projectName.trim()) void route("project", selected, projectName.trim());
              }}
            >
              <TextField
                autoFocus
                aria-label="Project name"
                placeholder="Which project?"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setProjectAsk(false);
                  }
                }}
              />
              <Button size="sm" variant="primary" type="submit" disabled={!projectName.trim()} data-tip="Record these as being for this project">
                Done
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setProjectAsk(false)}>
                Cancel
              </Button>
            </form>
          ) : (
            <>
              {DESTS.map((d) => (
                <Button
                  key={d.dest}
                  size="sm"
                  variant={d.dest === "discard" ? "ghost" : "secondary"}
                  icon={d.icon}
                  kbd={d.key}
                  data-tip={d.tip}
                  onClick={() => choose(d.dest)}
                >
                  {d.label}
                </Button>
              ))}
              <Switch checked={newNote} label="New note" tip="To note makes one new note from everything selected instead of adding to today's note" onChange={setNewNote} />
              {suggest && hasAcceptable ? (
                <Button size="sm" variant="primary" icon="sparkles" kbd="Tab" className={styles.ai} data-tip="Send each item where the local model suggested" onClick={acceptSuggestions}>
                  Accept suggestions
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
