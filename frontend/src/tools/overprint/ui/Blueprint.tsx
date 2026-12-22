/**
 * Stand-in for Blueprint (blocks/arrangement, built by another package): the
 * print's blocks as a plain table. Replace with
 * <Blueprint score bodies selection onSelect onChange playheadBar onSeek locked view onView/>.
 */
import { removeBlock, type Print, roleLabel, trackIndex, type Doc } from "../model";
import type { Session } from "../session";
import s from "./Overprint.module.css";

export function Blueprint({ doc, print, session }: { doc: Doc; print: Print; session: Session }) {
  const tracks = trackIndex(doc);
  const edit = (id: string, patch: Partial<Print["blocks"][number]>) => session.replacePrint({ ...print, blocks: print.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
  const field = (id: string, label: string, value: number, key: "bar" | "bars" | "offset" | "gainDb", min: number) => (
    <input
      className={s.field}
      type="number"
      step={key === "gainDb" ? 1 : 0.25}
      min={min}
      aria-label={label}
      key={value}
      defaultValue={Math.round(value * 100) / 100}
      onBlur={(e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v) && v >= min && Math.abs(v - value) > 0.005) edit(id, { [key]: v });
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
  return (
    <div className={`${s.paper} ${s.bed}`} style={{ padding: 8 }}>
      <p className={s.hint}>Every block by number (B goes back to the bed). The full Blueprint view isn’t in this build yet.</p>
      <table className={s.table}>
        <thead>
          <tr>
            <th>Part</th>
            <th>At bar</th>
            <th>Bars</th>
            <th>From</th>
            <th>dB</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {[...print.blocks]
            .sort((a, b) => a.bar - b.bar)
            .map((b) => {
              const at = tracks.get(b.source);
              const name = at ? `${at.group.name} · ${roleLabel(at.track.role)}` : "Loose sound";
              return (
                <tr key={b.id}>
                  <td>{name}</td>
                  <td>{field(b.id, `${name}: at bar`, b.bar, "bar", 0)}</td>
                  <td>{field(b.id, `${name}: bars`, b.bars, "bars", 0.25)}</td>
                  <td>{field(b.id, `${name}: from`, b.offset, "offset", 0)}</td>
                  <td>{field(b.id, `${name}: level`, b.gainDb, "gainDb", -40)}</td>
                  <td>
                    <button type="button" className={`${s.key} ${s.small}`} aria-label={`Remove ${name}`} onClick={() => session.replacePrint(removeBlock(print, b.id))}>
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}
