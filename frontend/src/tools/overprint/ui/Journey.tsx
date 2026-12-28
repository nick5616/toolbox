/** A row's name with its Journey button: one shape over the whole print. */
import { create } from "zustand";
import { drawn, FAR, SHAPES, type Row } from "../journeys";
import { useBed, type Item } from "./bedState";
import s from "./Bed.module.css";

const useFar = create<{ far: Partial<Record<Row, number>>; each: boolean }>(() => ({ far: {}, each: false }));

export function RowName({ row, label }: { row: Row; label: string }) {
  const { print, session, menu } = useBed();
  const what = row === "song" ? "the whole print" : label.toLowerCase();
  const items = (): Item[] => {
    const { far, each } = useFar.getState();
    const range = FAR[row];
    const now = far[row] ?? range?.now ?? 0;
    return [
      ...SHAPES[row].map((x) => ({ label: `${drawn(x.curve)}  ${x.name}`, run: () => void session.journey(row, x.id, useFar.getState().far[row] ?? range?.now ?? 0, useFar.getState().each) })),
      ...(range ? [{ label: "How far", slide: { ...range, now, set: (v: number) => useFar.setState({ far: { ...useFar.getState().far, [row]: v } }) } }] : []),
      ...(print.songs.length > 1 ? [{ label: "Start again with each song", checked: each, stay: true, run: () => useFar.setState({ each: !useFar.getState().each }) }] : []),
      ...(row === "tempo" || row === "key" ? [{ label: row === "tempo" ? "One tempo all the way" : "One key all the way", run: () => session.flatten(row) }] : []),
    ];
  };
  return (
    <div className={s.seatName}>
      {label}
      <button type="button" className={s.journey} aria-haspopup="menu" title={`A journey for ${what}: one shape from start to end`} aria-label={`A journey for ${what}`} onClick={(e) => menu({ x: e.clientX, y: e.clientY }, items, `Journey: ${what}`)}>
        <i aria-hidden /> Journey
      </button>
    </div>
  );
}
