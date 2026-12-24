/**
 * Keys: which song is the host, how the others follow it, and every stem's own
 * tuning. New copies are made while the old ones play; each comes in on a bar.
 */
import { useState } from "react";
import { KeyPicker } from "@/blocks/arrangement";
import { IconButton } from "@/components";
import { shiftKey, signed } from "@/lib/keys";
import { jamBoard, useJam, type Channel } from "../store";
import { mix, useMix } from "./board";
import { ROLE } from "./Column";
import type { KeyMatch, Tune } from "./types";
import s from "./keys.module.css";

const HOW: { id: KeyMatch; name: string; line: string }[] = [
  { id: "", name: "Off", line: "Every song in its own key" },
  { id: "exact", name: "Match the host", line: "Every song moves all the way into the host's key" },
  { id: "close", name: "Close to it", line: "Up to 3 semitones towards the host, where it still sits well" },
];

/** The host as the board sees it; read again whenever anything it depends on moves. */
function useHost(): string {
  useMix((m) => m.keyHost);
  useMix((m) => m.streams);
  useJam((j) => j.channels);
  return jamBoard().hostStream();
}

export function KeysButton({ open, onClick }: { open: boolean; onClick(): void }) {
  const match = useMix((m) => m.keyMatch);
  const waiting = useMix((m) => m.tuning.length);
  const host = useHost();
  const name = useMix((m) => m.streams.find((x) => x.id === host)?.name ?? "");
  return (
    <button type="button" className={s.button} aria-expanded={open} data-on={!!match || undefined} data-tip="Tune the songs to one host" onClick={onClick}>
      <b>Keys</b>
      <span>{waiting ? `making ${waiting}…` : match && (name || jamBoard().hostKey()) ? `follow ${name ? name.replace(/^.+ [–-] /, "") : jamBoard().hostKey()}` : "each its own"}</span>
    </button>
  );
}

export function Keys({ stemsOf, onClose }: { stemsOf: Map<string, Channel[]>; onClose(): void }) {
  const streams = useMix((m) => m.streams);
  const match = useMix((m) => m.keyMatch);
  const tunes = useMix((m) => m.tunes);
  const tuning = useMix((m) => m.tuning);
  const host = useHost();
  const board = jamBoard();
  return (
    <div className={s.panel} role="dialog" aria-label="Keys">
      <header>
        <b>Keys</b>
        <span className={s.how} role="radiogroup" aria-label="How songs follow the host's key">
          {HOW.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={match === x.id} onClick={() => mix.setKeys(host, x.id)}>
              {x.name}
            </button>
          ))}
        </span>
        <small>{HOW.find((x) => x.id === match)?.line}</small>
        <IconButton icon="x" size="sm" variant="ghost" label="Close Keys" onClick={onClose} />
      </header>
      <div className={s.songs}>
        {streams.map((x) => {
          const key = board.streamKey(x.id);
          const stems = stemsOf.get(x.id) ?? [];
          const lead = match !== "" && x.id === host;
          const by = stems.filter((c) => c.role !== "drums" && !tunes[c.id]?.key).map((c) => board.semisOf(c))[0] ?? 0;
          return (
            <section key={x.id} aria-label={x.name} data-host={lead || undefined} style={{ "--hue": x.color } as React.CSSProperties}>
              <h4 title={x.name}>{x.name}</h4>
              <div className={s.song}>
                <button type="button" aria-pressed={lead} disabled={!key} onClick={() => mix.setKeys(x.id, match || "exact")}>
                  {lead ? "Host" : "Make host"}
                </button>
                <KeyPicker value={key} label={`Key of ${x.name} as recorded`} onChange={(k) => mix.setStreamKey(x.id, k)} />
                <em>{by ? `${signed(by)} → ${shiftKey(key, by)}` : ""}</em>
              </div>
              {stems.map((c) => (
                <Stem key={c.id} c={c} now={board.semisOf(c)} tune={tunes[c.id]} waiting={tuning.includes(c.id)} />
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Stem({ c, now, tune, waiting }: { c: Channel; now: number; tune: Tune | undefined; waiting: boolean }) {
  const keep = (tune?.voice || (c.role.includes("vocal") ? "keep" : "follow")) === "keep";
  const still = !(c.bpm > 0);
  const step = (d: number) => mix.setTune(c.id, { key: "hand", semitones: Math.max(-12, Math.min(12, now + d)) });
  return (
    <div className={s.stem} data-waiting={waiting || undefined} style={{ "--ink": ROLE(c.role).color } as React.CSSProperties}>
      <span className={s.name} title={still ? `${c.name}: no beat was heard in it, so it can't be tuned` : c.name}>
        {c.name}
      </span>
      <select aria-label={`How ${c.name} is tuned`} disabled={still} value={tune?.key || (c.role === "drums" ? "own" : "")} onChange={(e) => mix.setTune(c.id, { key: e.target.value, semitones: now })}>
        {c.role !== "drums" && <option value="">With its song</option>}
        <option value="own">As recorded</option>
        <option value="hand">By hand</option>
      </select>
      <span className={s.step}>
        <button type="button" aria-label={`${c.name} down a semitone`} disabled={still || now <= -12} onClick={() => step(-1)}>
          −
        </button>
        <output aria-label={`${c.name}, semitones`}>{signed(now)}</output>
        <button type="button" aria-label={`${c.name} up a semitone`} disabled={still || now >= 12} onClick={() => step(1)}>
          +
        </button>
      </span>
      <label title="Formants stay put when the pitch moves, so a voice still sounds like the same person">
        <input type="checkbox" disabled={still} checked={keep} onChange={(e) => mix.setTune(c.id, { voice: e.target.checked ? "keep" : "follow" })} />
        Keep its tone
      </label>
      <Tone name={c.name} disabled={still} value={tune?.tone ?? 0} onChange={(tone) => mix.setTune(c.id, { tone })} />
    </div>
  );
}

/** The formants by themselves. A copy is made for each value, so it goes when she lets go. */
function Tone({ name, value, disabled, onChange }: { name: string; value: number; disabled: boolean; onChange(v: number): void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const done = () => {
    if (drag !== null && drag !== value) onChange(drag);
    setDrag(null);
  };
  const v = drag ?? value;
  return (
    <label className={s.tone} title="Formant shift: a bigger, deeper body to the left, a smaller, brighter one to the right. The notes stay. Double-click for none">
      Formant
      <input type="range" min={-6} max={6} step={0.5} value={v} disabled={disabled} aria-label={`Formant shift of ${name}`} onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} onDoubleClick={() => { setDrag(null); onChange(0); }} />
      <span>{signed(v)}</span>
    </label>
  );
}
