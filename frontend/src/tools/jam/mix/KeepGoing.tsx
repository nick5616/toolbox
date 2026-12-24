/** Keep it going (the DJ who takes over), and Rewind: what they look like. */
import { Button, Icon, IconButton, SegmentedControl } from "@/components";
import { LEAD, TURN_BARS, type Turn } from "../autopilot";
import type { Going } from "../storeAutopilot";
import { jamBoard, useJam } from "../store";
import s from "./keep.module.css";

/** What it is about to do, in a few words around the song's name (which a narrow bar leaves out). */
export function saying(g: Pick<Going, "next" | "bars" | "ready" | "alone">, playing: boolean): readonly [string, string, string] {
  if (!playing) return ["Starts when the music does", "", ""];
  if (!g.next) return [g.alone ? "Staying with this. Add songs to move on" : "Picking the next one", "", ""];
  if (g.bars >= 0 && g.bars <= LEAD && g.ready) return ["Coming in", `: ${g.next}`, ""];
  if (!g.ready) return ["Getting", ` ${g.next}`, " ready"];
  return ["Next", `: ${g.next}`, ` in ${g.bars} bars`];
}

/** The switch in the Next panel, with how long each song stays. */
export function KeepGoing() {
  const going = useJam((j) => j.going);
  const playing = useJam((j) => j.playing);
  return (
    <section className={s.keep} data-on={going.on || undefined} aria-label="Keep it going">
      <button type="button" role="switch" aria-checked={going.on} onClick={() => jamBoard().keepGoing(!going.on)} title="Picks the next song and brings it in for you. Touch anything and it waits">
        <Icon name="infinity" size={15} />
        <span>Keep it going</span>
        <i aria-hidden="true" />
      </button>
      {going.on && (
        <>
          <SegmentedControl
            size="sm"
            fullWidth
            aria-label="How long each song stays"
            value={going.turn}
            onChange={(v) => jamBoard().setTurn(v)}
            options={(["short", "medium", "long"] as const).map((v: Turn) => ({ value: v, label: v === "short" ? "Short" : v === "medium" ? "Mid" : "Long", tip: `About ${TURN_BARS[v]} bars a song` }))}
          />
          <p role="status">
            {going.waiting && <em>Your go. </em>}
            {saying(going, playing).join("")}
          </p>
        </>
      )}
    </section>
  );
}

/** The same in the bar along the bottom, seen from anywhere. */
export function Coming() {
  const going = useJam((j) => j.going);
  const playing = useJam((j) => j.playing);
  if (!going.on) return null;
  const [head, name, tail] = saying(going, playing);
  const said = head + name + tail;
  return (
    <span className={s.coming} data-waiting={going.waiting || undefined} title={going.waiting ? `You're mixing, so it waits. ${said}` : said}>
      <Icon name="infinity" size={14} />
      <span className={s.said}>
        {going.waiting && <em>Your go · </em>}
        <b>{head}</b>
        <i>{name}</i>
        <b>{tail}</b>
      </span>
      <IconButton icon="x" size="sm" variant="ghost" label="Stop keeping it going" onClick={() => jamBoard().keepGoing(false)} />
    </span>
  );
}

export function RewindButton() {
  const playing = useJam((j) => j.playing);
  const pass = useJam((j) => !!j.pass);
  const on = useJam((j) => j.rewinding);
  return (
    <Button size="sm" variant="secondary" icon="rotate-ccw" className={s.rewind} data-on={on || undefined} disabled={!playing || pass} onClick={() => jamBoard().rewind()} data-tip="Pull it back and start the part again (H)">
      Rewind
    </Button>
  );
}
