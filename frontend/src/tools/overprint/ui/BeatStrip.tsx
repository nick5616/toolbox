/**
 * The drum pattern, section by section, under the seats: press a section to
 * choose its pattern, drag across several (or hold Shift or Ctrl) to choose for
 * all of them at once.
 */
import { useEffect, useRef, useState } from "react";
import { useWindowKey } from "@/lib/shortcuts";
import type { Section } from "../model";
import { useOverprint } from "../session";
import { useBed, type Item } from "./bedState";
import { kindOfSection } from "./loud";
import { RowName } from "./Journey";
import s from "./Bed.module.css";

export function BeatStrip() {
  const { doc, print, px, session, menu, playFrom } = useBed();
  const styles = useOverprint((x) => x.menu?.styles) ?? [];
  const [picked, setPicked] = useState<string[]>([]);
  const from = useRef<{ i: number; add: string[]; moved: boolean } | null>(null);
  const kit = doc.sounds.some((x) => x.kind === "one-shot" && x.hit && x.use !== "hand");
  const cut = doc.groups.find((g) => g.tracks.some((t) => t.role === "drums"));
  const sections = [...print.sections].sort((a, b) => a.bar - b.bar);
  const here = sections.filter((x) => picked.includes(x.id));

  useEffect(() => setPicked([]), [print.id]);
  useWindowKey("keydown", (e) => {
    if (e.key === "Escape" && picked.length) setPicked([]);
  });

  const own = (id: string) => print.drums?.sections?.find((x) => x.section === id)?.style ?? "";
  const nameOf = (id: string) => (id === "none" ? "No pattern" : (styles.find((x) => x.id === id)?.name ?? id));
  const played = new Map<string, number>();
  const hits = new Set(doc.sounds.filter((x) => x.kind === "one-shot").map((x) => x.id));
  for (const b of print.blocks) if (hits.has(b.source)) played.set(b.section, (played.get(b.section) ?? 0) + 1);

  const choose = (at: { x: number; y: number }, list: Section[]) => {
    const ids = list.map((x) => x.id);
    const kind = list.length === 1 ? kindOfSection(list[0]!.name) : "";
    const alike = kind ? sections.filter((x) => kindOfSection(x.name) === kind) : [];
    const now = [...new Set(ids.map(own))];
    const lay = (to: string[], style: string) => {
      setPicked([]);
      void session.laySections(to, style);
    };
    const patterns = (to: string[], ticks: boolean): Item[] => [
      ...styles.filter((x) => x.id !== "auto").map((x) => ({ label: x.name, ...(ticks ? { checked: now.length === 1 && now[0] === x.id } : {}), run: () => lay(to, x.id) })),
      { label: "No pattern", ...(ticks ? { checked: now.length === 1 && now[0] === "none" } : {}), run: () => lay(to, "none") },
      { label: "As the whole print", ...(ticks ? { checked: now.length === 1 && now[0] === "" } : {}), run: () => lay(to, "") },
    ];
    menu(
      at,
      () => [
        ...patterns(ids, true),
        ...(alike.length > 1 ? [{ label: `Every ${list[0]!.name.split(":")[0]!.toLowerCase()} (${alike.length})`, sub: patterns(alike.map((x) => x.id), false) }] : []),
        { label: "Play from here", run: () => playFrom(list[0]!.bar) },
      ],
      list.length > 1 ? `Pattern for ${list.length} sections` : `${list[0]!.name}: pattern`,
    );
  };

  if (!kit)
    return cut ? (
      <div className={`${s.row} ${s.seatRow}`}>
        <div className={s.seatName}>Pattern</div>
        <div className={s.seats} style={{ width: print.bars * px }}>
          <button type="button" className={s.seat} data-empty style={{ left: 0, width: print.bars * px - 2 }} title="Patterns play drum hits of your own" onClick={() => void session.cutHits(cut.id)}>
            <span>+ cut hits from {cut.name.split(" – ").pop()} to add a pattern</span>
          </button>
        </div>
      </div>
    ) : null;

  const span = (a: number, b: number) => sections.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id);
  return (
    <div className={`${s.row} ${s.seatRow}`} role="group" aria-label="Drum pattern, section by section">
      <RowName row="pattern" label="Pattern" />
      <div className={s.seats} style={{ width: print.bars * px }}>
        {sections.map((sec, i) => {
          const mine = own(sec.id);
          const n = played.get(sec.id) ?? 0;
          const label = mine ? nameOf(mine) : n ? "Fits" : "Rests";
          return (
            <button
              key={sec.id}
              type="button"
              className={`${s.seat} ${s.beat}`}
              aria-haspopup="menu"
              aria-pressed={picked.includes(sec.id)}
              data-own={!!mine}
              data-empty={!n}
              style={{ left: sec.bar * px, width: Math.max(4, sec.bars * px - 2) }}
              title={`${sec.name}: ${label.toLowerCase()}, ${n} hits. Press to choose; drag across several to choose for all`}
              aria-label={`${sec.name}, pattern: ${label}. Choose`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const add = e.ctrlKey || e.metaKey ? picked : [];
                const first = e.shiftKey && picked.length ? sections.findIndex((x) => x.id === picked[0]) : i;
                from.current = { i: first, add, moved: first !== i || add.length > 0 };
                setPicked([...new Set([...add, ...span(first, i)])]);
                e.currentTarget.releasePointerCapture?.(e.pointerId);
              }}
              onPointerEnter={(e) => {
                const f = from.current;
                if (!f || !(e.buttons & 1)) return;
                f.moved ||= f.i !== i;
                setPicked([...new Set([...f.add, ...span(f.i, i)])]);
              }}
              onPointerUp={(e) => {
                const f = from.current;
                from.current = null;
                if (!f) return;
                // Ctrl gathers; the last one pressed without it, or a drag, asks
                if (e.ctrlKey || e.metaKey) return;
                const ids = [...new Set([...f.add, ...span(f.i, i)])];
                choose({ x: e.clientX, y: e.clientY }, sections.filter((x) => ids.includes(x.id)));
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                choose({ x: r.left, y: r.bottom }, here.length > 1 && picked.includes(sec.id) ? here : [sec]);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                choose({ x: e.clientX, y: e.clientY }, here.length > 1 && picked.includes(sec.id) ? here : [sec]);
              }}
            >
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
