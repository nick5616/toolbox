import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Banner, Button, EmptyState, IconButton, SegmentedControl, Spinner, TextField, toast } from "@/components";
import { type AtlasModel, NODE_KINDS, buildModel, emptyModel, searchLabels, shortestPath, type WireGraph } from "@/atlas/model";
import { useAppWindow } from "@/desktop/window/context";
import { AtlasService } from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { useToolHandoff } from "@/lib/embed";
import { toAppError } from "@/lib/errors";
import type { ToolViewProps } from "@/tools";
import { openNode } from "./actions";
import { AtlasCanvas, type AtlasCanvasApi, type AtlasMode } from "./AtlasCanvas";
import { Inspector } from "./Inspector";
import styles from "./atlas.module.css";

const DAY = 86_400_000;
const RUNNING_POLL_MS = 4000;
const KIND_TOKEN = ["--light-you", "--light-ok", "--fg-subtle", "--fg", "--light-ai", "--fg-faint"] as const;
const KIND_LABEL = ["Notes", "Projects", "Files", "Tools", "Pipelines", "Tags"] as const;

/** Monday 00:00 (local) of the week `back` weeks before this one, in Unix ms. */
export function weekStartMs(back: number, now: Date = new Date()): number {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - back * 7);
  return d.getTime();
}

function weekLabel(startMs: number): string {
  const a = new Date(startMs);
  const b = new Date(startMs + 6 * DAY);
  const f = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${f(a)} – ${f(b)}`;
}

export default function AtlasView({ moduleId: _moduleId }: ToolViewProps) {
  const win = useAppWindow();
  const visible = win ? win.visible && !win.minimized : true;
  const [mode, setMode] = useState<AtlasMode>("all");
  const [aroundId, setAroundId] = useState("");
  const [weekBack, setWeekBack] = useState(0);
  const [reload, setReload] = useState(0);
  const [graph, setGraph] = useState<WireGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unsupported, setUnsupported] = useState("");
  const [selected, setSelected] = useState(-1);
  const [query, setQuery] = useState("");
  const [tracing, setTracing] = useState(false);
  const [path, setPath] = useState<number[]>([]);
  const [running, setRunning] = useState<number[]>([]);
  const [settle, setSettle] = useState(1);
  const canvas = useRef<AtlasCanvasApi>(null);
  const search = useRef<HTMLInputElement>(null);

  const weekStart = weekStartMs(weekBack);
  const model: AtlasModel = useMemo(() => (graph ? buildModel(graph, Date.now()) : emptyModel()), [graph]);
  const marks = useMemo(() => searchLabels(model, query), [model, query]);
  const idIndex = useMemo(() => new Map(model.ids.map((id, i) => [id, i])), [model]);

  // Load the graph for the view.
  useEffect(() => {
    let live = true;
    setLoading(true);
    const call =
      mode === "timeline" ? AtlasService.Timeline(weekStart) : mode === "around" && aroundId ? AtlasService.Around(aroundId, 2) : AtlasService.All(0);
    call
      .then((g) => {
        if (!live) return;
        setGraph(g as unknown as WireGraph);
        setError("");
      })
      .catch((e: unknown) => {
        if (!live) return;
        setError(toAppError(e).message);
        setGraph(null);
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [mode, aroundId, weekStart, reload]);

  // A new graph starts with no path; an Around view starts on its centre.
  useEffect(() => {
    setSelected(model.center >= 0 ? model.center : -1);
    setPath([]);
    setTracing(false);
  }, [model]);

  // Running work glows ember: ask while the window is visible.
  useEffect(() => {
    if (!visible || model.n === 0) return;
    let live = true;
    const poll = () =>
      AtlasService.Running()
        .then((ids) => {
          if (!live) return;
          const next = (ids ?? []).map((id) => idIndex.get(id)).filter((i): i is number => i !== undefined);
          setRunning((cur) => (cur.length === next.length && cur.every((v, k) => v === next[k]) ? cur : next));
        })
        .catch(() => undefined);
    void poll();
    const t = setInterval(poll, RUNNING_POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [visible, model, idIndex]);

  // "Show in Atlas": a file, a note or a project arrives from another tool.
  useToolHandoff("atlas", (h) => {
    if (h.project?.id) {
      setAroundId(`project:${h.project.id}`);
      setMode("around");
      return;
    }
    const first = h.inputs[0];
    if (!first) return;
    AtlasService.NodeFor(first)
      .then((id) => {
        if (!id) return;
        setAroundId(id);
        setMode("around");
      })
      .catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));
  });

  const onSelect = useCallback(
    (i: number) => {
      if (tracing && selected >= 0 && i !== selected) {
        const p = shortestPath(model, selected, i);
        setTracing(false);
        if (p.length === 0) {
          toast({ title: "Those two aren't connected", tone: "neutral" });
          return;
        }
        setPath(p);
        canvas.current?.frame(p);
        return;
      }
      setSelected(i);
      setPath([]);
    },
    [tracing, selected, model],
  );

  const clear = useCallback(() => {
    setSelected(-1);
    setPath([]);
    setTracing(false);
  }, []);

  const around = useCallback(
    (i: number) => {
      setAroundId(model.ids[i]!);
      setMode("around");
    },
    [model],
  );

  const open = useCallback(
    (i: number) => {
      if (model.kind[i] === 5) around(i);
      else void openNode(model, i);
    },
    [model, around],
  );

  const pickMode = (m: AtlasMode) => {
    if (m === "around" && !aroundId) {
      if (selected < 0) {
        toast({ title: "Pick a point first, then choose Around", tone: "neutral" });
        return;
      }
      setAroundId(model.ids[selected]!);
    }
    setMode(m);
  };

  const submitSearch = () => {
    const first = marks[0];
    if (first === undefined) return;
    setSelected(first);
    canvas.current?.frame([first]);
  };

  useCommands(
    [
      { id: "atlas.search", title: "Search the Atlas", section: "Atlas", icon: "search", keywords: ["find", "constellation", "graph"], run: () => search.current?.focus() },
      { id: "atlas.fit", title: "Fit everything in the Atlas", section: "Atlas", icon: "locate", run: () => canvas.current?.frame() },
    ],
    [],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      if (tracing || path.length > 0 || selected >= 0) {
        e.preventDefault();
        clear();
      }
    } else if (e.key === "Enter" && selected >= 0 && (e.target as HTMLElement).tagName === "CANVAS") {
      open(selected);
    } else if (e.key === "/" && (e.target as HTMLElement).tagName === "CANVAS") {
      e.preventDefault();
      search.current?.focus();
    }
  };

  const empty = !loading && !error && model.n === 0;
  const legend = useMemo(() => NODE_KINDS.map((_, i) => ({ label: KIND_LABEL[i]!, token: KIND_TOKEN[i]! })), []);

  if (unsupported) {
    return (
      <div className={styles.root}>
        <div className={styles.empty}>
          <EmptyState icon="orbit" title="Atlas needs WebGL 2" body={`${unsupported}. Your graphics driver or the web view doesn't offer it.`} />
        </div>
      </div>
    );
  }

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className={styles.root} onKeyDown={onKeyDown}>
      {graph && (
        <AtlasCanvas
          ref={canvas}
          model={model}
          mode={mode}
          weekStart={weekStart}
          active={visible}
          selected={selected}
          marks={marks}
          path={path}
          running={running}
          onSelect={onSelect}
          onOpen={open}
          onBackground={() => (tracing ? setTracing(false) : clear())}
          onSettle={setSettle}
          onUnsupported={setUnsupported}
        />
      )}

      <div className={styles.bar} role="toolbar" aria-label="Atlas">
        <div className={styles.barGroup}>
          <SegmentedControl
            size="sm"
            aria-label="View"
            value={mode}
            onChange={pickMode}
            options={[
              { value: "all", label: "All", tip: "Everything, newest first" },
              { value: "around", label: "Around this", tip: "A point and what is within two steps of it", disabled: !aroundId && selected < 0 },
              { value: "timeline", label: "Timeline", tip: "A river of one week" },
            ]}
          />
        </div>
        {mode === "timeline" && (
          <div className={styles.barGroup}>
            <IconButton size="sm" icon="chevron-left" label="Earlier week" onClick={() => setWeekBack((w) => w + 1)} />
            <span className={styles.week} aria-live="polite">
              {weekBack === 0 ? "This week" : weekLabel(weekStart)}
            </span>
            <IconButton size="sm" icon="chevron-right" label="Later week" disabled={weekBack === 0} onClick={() => setWeekBack((w) => Math.max(0, w - 1))} />
          </div>
        )}
        <TextField
          ref={search}
          size="sm"
          icon="search"
          wrapperClassName={styles.search}
          placeholder="Find a note, file, project…"
          aria-label="Search the Atlas"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitSearch();
            if (e.key === "Escape") setQuery("");
            e.stopPropagation();
          }}
          trailing={query ? <IconButton size="sm" icon="x" label="Clear search" onClick={() => setQuery("")} /> : undefined}
        />
        <span className={styles.spacer} />
        <div className={styles.barGroup}>
          <IconButton size="sm" icon="locate" label="Fit everything" onClick={() => canvas.current?.frame()} />
          <IconButton size="sm" icon="refresh-cw" label="Reload" onClick={() => setReload((r) => r + 1)} />
        </div>
      </div>

      {error && (
        <div className={styles.empty}>
          <Banner tone="danger" title="Couldn't load the Atlas">
            {error}
            <Button size="sm" variant="secondary" onClick={() => setReload((r) => r + 1)}>
              Try again
            </Button>
          </Banner>
        </div>
      )}
      {loading && !graph && (
        <div className={styles.empty}>
          <Spinner label="Loading the Atlas" />
        </div>
      )}
      {empty && (
        <div className={styles.empty}>
          <EmptyState
            icon="orbit"
            title={mode === "timeline" ? "Nothing happened this week" : "Nothing here yet"}
            body="Make something with a tool, write a note or start a project, and it appears here, joined to what it came from."
          />
        </div>
      )}

      {graph && (
        <Inspector model={model} selected={selected} tracing={tracing} onSelect={onSelect} onOpen={open} onAround={around} onTrace={() => setTracing((t) => !t)} onClear={clear} />
      )}
      {model.n > 0 && (
        <>
          <div className={styles.status} aria-live="polite">
            {settle < 1 && (
              <span className={styles.arranging}>
                <Spinner size={12} label="Arranging" /> Arranging {Math.round(settle * 100)}%
              </span>
            )}
            {model.truncated && <span>Newest {model.n.toLocaleString()} of {model.total.toLocaleString()}</span>}
            <span className={styles.legend}>
              {legend.map((l) => (
                <span key={l.label} className={styles.legendItem}>
                  <span className={styles.dot} style={{ "--dot": `var(${l.token})` } as React.CSSProperties} />
                  {l.label}
                </span>
              ))}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
