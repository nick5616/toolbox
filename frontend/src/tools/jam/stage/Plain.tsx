/** The plain view of the body (B): the same gestures as ordinary controls, and what each stem is. */
import { describeGenome, organWords, type Genome } from "@/blocks/looks/body";
import { Button } from "@/components";
import { jamBoard, useJam } from "../store";
import { HAND_CONTROLS, type HandControl } from "./controls";
import { drop } from "./Creature";
import s from "./stage.module.css";
import { shortName } from "./shared";

const NAMES: Record<HandControl, string> = { squeeze: "Squeeze", stretch: "Stretch", lift: "Lift", apart: "Pull apart", shake: "Shake" };

function Row({ id }: { id: HandControl }) {
  const v = useJam((j) => j.values[`master/body.${id}`] ?? 0);
  return (
    <label className={s.plainRow}>
      <span>{NAMES[id]}</span>
      <input type="range" min={0} max={1} step={0.01} value={v} aria-label={NAMES[id]} onChange={(e) => jamBoard().set("master", `body.${id}`, Number(e.target.value))} onDoubleClick={() => jamBoard().set("master", `body.${id}`, 0)} />
      <output>{Math.round(v * 100)}%</output>
    </label>
  );
}

export function Plain({ genome }: { genome: Genome | null }) {
  const channels = useJam((j) => j.channels);
  const values = useJam((j) => j.values);
  return (
    <div className={s.plain} role="group" aria-label="The body, as plain controls">
      <p>{genome ? `${describeGenome(genome)}.` : "Not grown yet."}</p>
      {HAND_CONTROLS.map((id) => (
        <Row key={id} id={id} />
      ))}
      <Button size="sm" variant="secondary" onClick={drop} data-tip="Lifts it and lands on the next downbeat (D)">
        Drop
      </Button>
      <table>
        <thead>
          <tr>
            <th>Sound</th>
            <th>On the body</th>
            <th>Heard</th>
          </tr>
        </thead>
        <tbody>
          {channels.map((c) => {
            const off = (values[`${c.id}/mute`] ?? 0) >= 0.5;
            return (
              <tr key={c.id}>
                <td>{shortName(c.name)}</td>
                <td>{genome ? organWords(genome, c.id) : "—"}</td>
                <td>
                  <button type="button" aria-pressed={off} aria-label={`Mute ${shortName(c.name)}`} onClick={() => jamBoard().toggle(c.id, "mute")}>
                    {off ? "muted" : "playing"}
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
