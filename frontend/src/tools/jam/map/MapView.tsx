/**
 * The performance map: the take as a long-exposure photograph. Every line of
 * light is a move you can take hold of.
 */
import { labelOf } from "@/lib/trackLabels";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { drawExposure, bookend, lanesFor, moveBox, msOf, xOf, yOf, vOf, type Lane, type Scene } from "@/blocks/performance/draw";
import { copyMove, moveTo, resize, resizeFromStart, retarget, restore, reverse, smooth, snapMs, barAt, msAtBeat, beatAt, removedBefore, newId, type Snap } from "@/blocks/performance/path";
import { moveName, sentence } from "@/blocks/performance/sentences";
import type { Move, TempoPoint, Version } from "@/blocks/performance/types";
import type { SoundPlan } from "@/blocks/live-audio/types";
import { Button, IconButton, SegmentedControl, Select, toast } from "@/components";
import { JamService, type Jam } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useWindowKey } from "@/lib/shortcuts";
import { jamBoard, useJam } from "../store";
import { makeDescribe, type LaneName } from "../session/describe";
import { readPalette } from "../ui/palette";
import { apply, asPlayed, changeMoves, choose, open, redo, removeVersion, sorted, undo, type Editing } from "./edits";
import { ExportBar } from "./ExportBar";
import { Inspector } from "./Inspector";
import { useListen } from "./useListen";
import s from "./map.module.css";

const AXIS = 22;

interface Loaded {
  perf: Jam.Performance;
  lanes: LaneName[];
}

/** After a cut, session time and heard time part company. */
function sessionTime(cuts: Version["cuts"], heard: number): number {
  let ms = heard;
  for (let i = 0; i < 4; i++) ms = heard + removedBefore(cuts, ms);
  return ms;
}

export function MapView({ sessionId }: { sessionId: string }) {
  const stamp = useJam((j) => j.stamp);
  const snap = useJam((j) => j.snap);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [saved, setSaved] = useState<Jam.SavedMove[]>([]);
  const [error, setError] = useState("");
  const pick = useRef("");
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dirty = useRef<Editing | null>(null);
  const [palette, setPalette] = useState(() => readPalette(null));

  useEffect(() => setPalette(readPalette(root.current)), [loaded]);

  useEffect(() => {
    let live = true;
    setError("");
    void (async () => {
      try {
        const perf = await JamService.Performance(sessionId);
        const r = await JamService.VersionPlan(sessionId, null);
        if (!live) return;
        const lanes = (r.plan as unknown as SoundPlan).lanes.map((l) => ({ id: l.id, name: labelOf((r.plan as unknown as SoundPlan).buffers.find((b) => b.id === l.id)?.path ?? "", l.name), side: l.side }));
        setLoaded({ perf, lanes });
        setEditing(open((perf.asPlayed ?? []) as unknown as Move[], (perf.versions ?? []) as unknown as Version[], pick.current));
        setSelected([]);
      } catch (e) {
        if (live) setError(toAppError(e).message);
      }
    })();
    void JamService.SavedMoves().then((m) => live && setSaved(m ?? []));
    return () => {
      live = false;
    };
  }, [sessionId, stamp]);

  // Versions are saved as they change; the recording never is.
  const flush = useCallback(() => {
    const e = dirty.current;
    dirty.current = null;
    if (e) void JamService.SaveVersions(sessionId, e.versions as unknown as Jam.Version[]).catch((err: unknown) => toast({ title: toAppError(err).message, tone: "danger" }));
  }, [sessionId]);
  useEffect(() => {
    if (!dirty.current) return;
    const t = window.setTimeout(flush, 500);
    return () => window.clearTimeout(t);
  }, [editing, flush]);
  useEffect(() => flush, [flush]);

  const update = useCallback((fn: (e: Editing) => Editing) => {
    setEditing((e) => {
      if (!e) return e;
      const next = fn(e);
      if (next.versions !== e.versions) dirty.current = next;
      pick.current = next.current.id;
      return next;
    });
  }, []);
  const edit = useCallback((change: (v: Version) => Version, merge = false) => update((e) => apply(e, change, merge)), [update]);

  const perf = loaded?.perf;
  const version = editing?.current ?? null;
  const describe = useMemo(() => makeDescribe(loaded?.lanes ?? [], perf?.controls ?? [], perf?.bpm ?? 120, palette), [loaded, perf, palette]);
  const tempo = useMemo(() => (perf?.tempo ?? []) as TempoPoint[], [perf]);
  const listen = useListen(sessionId, (version?.id ? version : null) as unknown as Jam.Version | null);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const o = new ResizeObserver(([x]) => setSize({ w: x!.contentRect.width, h: x!.contentRect.height }));
    o.observe(el);
    return () => o.disconnect();
  }, [loaded]);

  const length = perf?.info.lengthMs ?? 0;
  const width = Math.max(1, Math.round(size.w * zoom));
  const height = Math.max(1, Math.round(size.h));
  const lanes: Lane[] = useMemo(() => (version ? lanesFor(version.moves, describe, height, AXIS) : []), [version, describe, height]);
  const scene: Scene | null = useMemo(() => {
    if (!perf || !version || !size.w) return null;
    const bars: Array<{ ms: number; bar: number }> = [];
    const total = barAt(tempo, length);
    const every = Math.max(1, Math.ceil(total / Math.max(1, width / 26)));
    for (let bar = 1; bar <= total; bar += every) bars.push({ ms: msAtBeat(tempo, (bar - 1) * 4), bar });
    return { width, height, fromMs: 0, toMs: Math.max(1, length), lengthMs: length, peaks: perf.info.peaks ?? [], moves: version.moves, cuts: version.cuts, describe, palette, lanes, selected: new Set(selected), bars };
  }, [perf, version, size.w, width, height, length, tempo, describe, palette, lanes, selected]);

  const playheadMs = sessionTime(version?.cuts ?? [], listen.ms);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || !scene) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    // very wide maps keep within what a canvas can hold
    const k = Math.min(dpr, 16000 / scene.width);
    c.width = Math.round(scene.width * k);
    c.height = Math.round(scene.height * dpr);
    ctx.setTransform(k, 0, 0, dpr, 0, 0);
    drawExposure(ctx, { ...scene, playheadMs, developed: listen.developing ?? undefined });
  }, [scene, playheadMs, listen.developing]);

  // ---------- pointing ----------

  type Drag = { kind: "move" | "start" | "end" | "from" | "to"; id: string; x: number; y: number; base: Version; moved: boolean };
  const drag = useRef<Drag | null>(null);

  const down = (e: React.PointerEvent, m: Move, kind: Drag["kind"]) => {
    if (e.button !== 0 || !version) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    let chosen = selected;
    if (e.shiftKey && kind === "move") chosen = selected.includes(m.id) ? selected.filter((x) => x !== m.id) : [...selected, m.id];
    else if (!selected.includes(m.id)) chosen = [m.id];
    setSelected(chosen);
    drag.current = { kind, id: m.id, x: e.clientX, y: e.clientY, base: version, moved: false };
  };

  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !scene) return;
    if (!d.moved && Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 4) return;
    const first = !d.moved;
    d.moved = true;
    const m = d.base.moves.find((x) => x.id === d.id);
    if (!m) return;
    const dms = msOf(scene, e.clientX - d.x) - scene.fromMs;
    // Alt overrides Snap.
    const snapped = (ms: number) => snapMs(tempo, ms, e.altKey ? "off" : snap);
    const ids = new Set(d.kind === "move" && selected.includes(d.id) ? selected : [d.id]);
    let change: (x: Move) => Move;
    if (d.kind === "move") {
      const delta = snapped(Math.max(0, m.startMs + dms)) - m.startMs;
      change = (x) => moveTo(x, x.startMs + delta);
    } else if (d.kind === "end") change = (x) => resize(x, Math.max(10, snapped(m.startMs + m.durationMs + dms) - m.startMs));
    else if (d.kind === "start") change = (x) => resizeFromStart(x, snapped(m.startMs + dms));
    else {
      const info = describe(m.target, m.control);
      const lane = lanes.find((l) => l.id === info.family);
      if (!lane) return;
      const rect = canvas.current!.getBoundingClientRect();
      const v = vOf(lane, e.clientY - rect.top);
      change = (x) => (d.kind === "from" ? retarget(x, v, x.to) : retarget(x, x.from, v));
    }
    // Every step of a drag starts again from how things were when it began.
    edit((v) => changeMoves({ ...v, moves: d.base.moves }, ids, change), !first);
  };

  const up = () => (drag.current = null);

  // ---------- keys ----------

  const chosen = useMemo(() => version?.moves.filter((m) => selected.includes(m.id)) ?? [], [version, selected]);

  const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;

  useWindowKey("keydown", (e) => {
    if (e.defaultPrevented || typing(e.target) || !version) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key === "z" || key === "y") {
        e.preventDefault();
        update(key === "y" || e.shiftKey ? redo : undo);
      } else if (key === "a") {
        e.preventDefault();
        setSelected(version.moves.filter((m) => !describe(m.target, m.control).hidden && !bookend(m, length)).map((m) => m.id));
      }
      return;
    }
    if (key === " " && !(e.target instanceof HTMLElement && e.target.closest("button:not([data-move])"))) {
      e.preventDefault();
      listen.toggle();
      return;
    }
    if (key === "escape") {
      setSelected([]);
      return;
    }
    if (!chosen.length) return;
    const ids = new Set(selected);
    const each = (fn: (m: Move) => Move) => {
      e.preventDefault();
      edit((v) => changeMoves(v, ids, fn));
    };
    const beat = 60000 / (perf?.bpm || 120);
    const nudge = e.shiftKey ? beat : 10;
    if (key === "arrowleft") each((m) => moveTo(m, m.startMs - nudge));
    else if (key === "arrowright") each((m) => moveTo(m, m.startMs + nudge));
    else if (key === "[") each((m) => resize(m, m.durationMs * 0.9));
    else if (key === "]") each((m) => resize(m, m.durationMs * 1.1 + 10));
    else if (key === "arrowup") each((m) => (e.shiftKey ? retarget(m, m.from + 0.02, m.to) : retarget(m, m.from, m.to + 0.02)));
    else if (key === "arrowdown") each((m) => (e.shiftKey ? retarget(m, m.from - 0.02, m.to) : retarget(m, m.from, m.to - 0.02)));
    else if (key === "r") each(reverse);
    else if (key === "s") each(smooth);
    else if (key === "f") each(restore);
    else if (key === "o") each((m) => ({ ...m, off: !m.off }));
    else if (key === "delete" || key === "backspace") {
      e.preventDefault();
      edit((v) => ({ ...v, moves: v.moves.filter((m) => !ids.has(m.id)) }));
      setSelected([]);
    } else if (key === "c") {
      e.preventDefault();
      const first = Math.min(...chosen.map((m) => m.startMs));
      const added = chosen.map((m) => copyMove(m, m.startMs - first + playheadMs));
      edit((v) => ({ ...v, moves: sorted([...v.moves, ...added]) }));
      setSelected(added.map((m) => m.id));
    }
  });

  if (error) return <p className={s.empty} role="alert">{error}</p>;
  if (!perf || !editing || !version) {
    return (
      <div className={s.map} ref={root}>
        <p className={s.empty} role="status">
          Developing…
        </p>
      </div>
    );
  }

  const saveMove = async (name: string) => {
    try {
      const at = Math.min(...chosen.map((m) => m.startMs));
      const bpm = [...tempo].reverse().find((t) => t.ms <= at && t.bpm > 0)?.bpm ?? perf.bpm;
      const out = await JamService.SaveMove({ id: "", name, savedAt: 0, bars: 0, tempoBpm: bpm, moves: chosen as unknown as Jam.Gesture[] });
      setSaved((l) => [out, ...l.filter((x) => x.id !== out.id)]);
      toast({ title: `Saved “${out.name}” to your moves`, tone: "success" });
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };

  const insertSaved = (id: string) => {
    const mv = saved.find((x) => x.id === id);
    if (!mv) return;
    // Lands at the playhead, on the parts it was played on (or the chosen one).
    const onto = chosen[0]?.target;
    const single = new Set((mv.moves ?? []).map((g) => g.target)).size === 1;
    const at = snapMs(tempo, playheadMs, snap);
    const added = (mv.moves ?? []).map((g) => {
      const m = g as unknown as Move;
      return { ...m, id: newId("lib"), startMs: at + m.startMs, target: onto && single ? onto : m.target, layer: 0, off: false };
    });
    edit((v) => ({ ...v, moves: sorted([...v.moves, ...added]) }));
    setSelected(added.map((m) => m.id));
  };

  const playOver = async () => {
    flush();
    listen.stop();
    // "As played" never changes: a pass over it makes a new version of its own.
    const under = version.id ? version : { ...asPlayed(perf.asPlayed as unknown as Move[]), id: newId("v"), name: `Version ${editing.versions.length + 1}` };
    await jamBoard().startPass(sessionId, under as unknown as Jam.Version);
  };

  const shown = version.moves.filter((m) => !describe(m.target, m.control).hidden && !bookend(m, length));
  const removed = version.cuts.reduce((n, c) => n + (c.endMs - c.startMs), 0);

  return (
    <div className={s.map} ref={root}>
      <div className={s.bar}>
        <Button size="sm" variant="primary" icon={listen.playing || listen.developing !== null ? "square" : "play"} onClick={listen.toggle} data-tip="Space">
          {listen.developing !== null ? `Developing ${Math.round(listen.developing * 100)}%` : listen.playing ? "Stop" : "Listen"}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => void playOver()} data-tip="Play the map back and add moves on top. Only what you touch is replaced.">
          Play over it
        </Button>
        <Select
          size="sm"
          aria-label="Version"
          value={version.id}
          onChange={(id) => {
            setSelected([]);
            update((e) => choose(e, id, (perf.asPlayed ?? []) as unknown as Move[]));
          }}
          options={[{ value: "", label: "As played" }, ...editing.versions.map((v) => ({ value: v.id, label: v.name }))]}
        />
        {version.id && (
          <IconButton
            icon="trash-2"
            size="sm"
            label="Delete this version (the recording stays)"
            onClick={() => update((e) => removeVersion(e, (perf.asPlayed ?? []) as unknown as Move[]))}
          />
        )}
        <IconButton icon="undo-2" size="sm" label="Undo" kbd="Mod+Z" disabled={!editing.past.length} onClick={() => update(undo)} />
        <IconButton icon="redo-2" size="sm" label="Redo" kbd="Mod+Shift+Z" disabled={!editing.future.length} onClick={() => update(redo)} />
        <SegmentedControl
          aria-label="Snap"
          value={snap}
          onChange={(v) => jamBoard().setSnap(v as Snap)}
          options={[
            { value: "off", label: "Off" },
            { value: "beat", label: "Beat" },
            { value: "bar", label: "Bar" },
          ]}
        />
        <IconButton icon="zoom-out" size="sm" label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, z / 1.6))} />
        <IconButton icon="zoom-in" size="sm" label="Zoom in" disabled={zoom >= 24} onClick={() => setZoom((z) => Math.min(24, z * 1.6))} />
        {saved.length > 0 && (
          <Select size="sm" aria-label="Add one of your saved moves at the playhead" value="" onChange={insertSaved} options={[{ value: "", label: "My moves…" }, ...saved.map((m) => ({ value: m.id, label: m.name }))]} />
        )}
        <span className={s.meta}>
          {shown.length} move{shown.length === 1 ? "" : "s"}
          {removed > 0 ? ` · ${(removed / 1000).toFixed(1)} s cut` : ""}
        </span>
      </div>

      <div className={s.frame}>
        <div className={s.laneLabels} aria-hidden="true">
          {lanes.map((l) => (
            <span key={l.id} style={{ top: l.y, height: l.h }}>
              {l.label}
            </span>
          ))}
        </div>
        <div className={s.scroller} ref={scroller}>
          <div
            className={s.surface}
            style={{ width, height }}
            onPointerDown={(e) => {
              if (!scene) return;
              setSelected([]);
              const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
              const ms = msOf(scene, x);
              listen.seek(ms - removedBefore(version.cuts, ms));
            }}
          >
            <canvas ref={canvas} style={{ width, height }} aria-hidden />
            {scene?.bars?.map((b) => (
              <span key={b.bar} className={s.barNo} style={{ left: xOf(scene, b.ms) }} aria-hidden="true">
                {b.bar}
              </span>
            ))}
            {scene &&
              shown.map((m) => {
                const info = describe(m.target, m.control);
                const lane = lanes.find((l) => l.id === info.family);
                if (!lane) return null;
                const box = moveBox(scene, lane, m);
                const on = selected.includes(m.id);
                const text = sentence(m, info, tempo);
                return (
                  <div key={m.id} className={s.hit} data-on={on || undefined} style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
                    <button
                      type="button"
                      data-move
                      aria-label={text}
                      aria-pressed={on}
                      data-tip={text}
                      onPointerDown={(e) => down(e, m, "move")}
                      onPointerMove={move}
                      onPointerUp={up}
                      onClick={(e) => {
                        // the keyboard's way in (Enter on a focused move)
                        if (e.detail === 0) setSelected(e.shiftKey ? [...selected, m.id] : [m.id]);
                      }}
                    />
                    {on && box.w > 6 && info.kind !== "jump" && info.kind !== "step" && (
                      <>
                        <span className={s.edge} data-side="start" onPointerDown={(e) => down(e, m, "start")} onPointerMove={move} onPointerUp={up} />
                        <span className={s.edge} data-side="end" onPointerDown={(e) => down(e, m, "end")} onPointerMove={move} onPointerUp={up} />
                      </>
                    )}
                    {on && info.kind === "knob" && (
                      <>
                        <span className={s.handle} data-tip={`From ${info.format(m.from)}`} style={{ left: 0, top: yOf(lane, m.from) - box.y, borderColor: info.color }} onPointerDown={(e) => down(e, m, "from")} onPointerMove={move} onPointerUp={up} />
                        <span className={s.handle} data-tip={`To ${info.format(m.to)}`} style={{ left: "100%", top: yOf(lane, m.to) - box.y, borderColor: info.color }} onPointerDown={(e) => down(e, m, "to")} onPointerMove={move} onPointerUp={up} />
                        <span className={s.tag} style={{ color: info.color }}>
                          {moveName(info)}
                        </span>
                      </>
                    )}
                  </div>
                );
              })}
            {scene &&
              version.cuts.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={s.restoreCut}
                  style={{ left: xOf(scene, (c.startMs + c.endMs) / 2) }}
                  aria-label={`Put back the ${((c.endMs - c.startMs) / 1000).toFixed(1)} seconds cut at bar ${barAt(tempo, c.startMs)}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => edit((v) => ({ ...v, cuts: v.cuts.filter((x) => x.id !== c.id) }))}
                >
                  Put back
                </button>
              ))}
          </div>
        </div>
        {shown.length === 0 && <p className={s.none}>Nothing was moved in this take. Play over it and add some.</p>}
      </div>

      <Inspector moves={chosen} describe={describe} tempo={tempo} snap={snap} playheadMs={playheadMs} edit={edit} select={setSelected} onSave={(n) => void saveMove(n)} />
      <ExportBar session={perf.info} version={version} describe={describe} tempo={tempo} palette={palette} onKept={() => useJam.setState((j) => ({ stamp: j.stamp + 1 }))} />
      <span className={s.srOnly}>Bar {barAt(tempo, playheadMs)}, beat {(Math.floor(beatAt(tempo, playheadMs)) % 4) + 1}</span>
    </div>
  );
}
