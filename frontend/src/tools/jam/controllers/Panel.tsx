/** Controllers: what is plugged in, Learn, and every binding (name it, change how it works, forget it). */
import { useEffect, useState } from "react";
import { Button, IconButton, Select, toast } from "@/components";
import { JamService, type Jam } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { jamBoard, useJam } from "../store";
import { sayTarget } from "./board";
import type { Mode } from "./learn";
import { sayMessage } from "./midi";
import { isLaunchkeyMini } from "./preset";
import { Picture } from "./Picture";
import { connect, setLearning, statusWords, useControllers, usePreset } from "./store";
import s from "./controllers.module.css";

const MODES: { value: Mode; label: string }[] = [
  { value: "absolute", label: "Knob" },
  { value: "relative", label: "Encoder" },
  { value: "toggle", label: "Press" },
  { value: "hold", label: "Hold" },
];

const nameKey = (b: Jam.Binding) => `${b.device}|${b.message}`;

function useNames() {
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    void JamService.ControlNames()
      .then((n) => setNames((n ?? {}) as Record<string, string>))
      .catch(() => {});
  }, []);
  const rename = (key: string, name: string) => {
    const next = { ...names };
    if (name.trim()) next[key] = name.trim();
    else delete next[key];
    setNames(next);
    void JamService.SaveControlNames(next).catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));
  };
  return { names, rename };
}

export function Panel({ onClose }: { onClose: () => void }) {
  const status = useControllers((c) => c.status);
  const ports = useControllers((c) => c.ports);
  const learning = useControllers((c) => c.learning);
  const note = useControllers((c) => c.note);
  const waiting = useControllers((c) => c.waiting);
  const bindings = useJam((j) => j.bindings);
  useJam((j) => j.channels);
  const { names, rename } = useNames();
  const [editing, setEditing] = useState("");
  const devices = [...new Set(ports.map((p) => p.device))];
  const launchkey = devices.find(isLaunchkeyMini);
  useEffect(() => void connect(), []);

  const change = (id: string, patch: Partial<Jam.Binding>) => jamBoard().setBindings(bindings.map((b) => (b.id === id ? { ...b, ...patch } : b)));

  return (
    <aside className={s.panel} aria-label="Controllers">
      <header className={s.head}>
        <h2>Controllers</h2>
        <Button size="sm" variant={learning ? "primary" : "secondary"} aria-pressed={!!learning} onClick={() => setLearning(!learning)} data-tip="Touch a control on screen, then move the one on your controller">
          {learning ? "Done learning" : "Learn"}
        </Button>
        <IconButton icon="x" size="sm" label="Close" onClick={onClose} />
      </header>
      <p className={s.status} role="status">
        {status === "asking" ? "Asking for MIDI…" : status === "on" ? (devices.length ? devices.join(", ") : "Nothing is plugged in. Plug one in; it is noticed by itself.") : statusWords(status)}
        {status === "denied" && (
          <Button size="sm" variant="ghost" onClick={() => void connect()}>
            Try again
          </Button>
        )}
      </p>
      <Picture device={devices[0] ?? ""} />
      {launchkey && (
        <Button size="sm" variant="ghost" onClick={() => usePreset(launchkey)} data-tip="Knobs: the channels' volumes. Pads 1 to 8: mutes. Then panic, echo out, loops, freeze, trade, beat jumps. Strips: filter and tension">
          Put the Launchkey layout back
        </Button>
      )}
      {note && (
        <p className={s.note} role="status">
          {note.text}
          {note.undo && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                jamBoard().setBindings(note.undo!);
                useControllers.setState({ note: null });
              }}
            >
              Undo
            </Button>
          )}
        </p>
      )}
      {bindings.length === 0 ? (
        <p className={s.empty}>Nothing learned yet.</p>
      ) : (
        <ul className={s.list}>
          {bindings.map((b) => (
            <li key={b.id}>
              {editing === b.id ? (
                <input
                  className={s.rename}
                  autoFocus
                  aria-label="Name this control"
                  defaultValue={names[nameKey(b)] ?? ""}
                  placeholder={sayMessage(b.message)}
                  onBlur={(e) => {
                    rename(nameKey(b), e.currentTarget.value);
                    setEditing("");
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setEditing("");
                  }}
                />
              ) : (
                <button type="button" className={s.what} onClick={() => setEditing(b.id)} data-tip={`${sayMessage(b.message)}${b.device ? ` on ${b.device}` : ""}. Click to name it.`}>
                  <span>{names[nameKey(b)] ?? sayMessage(b.message)}</span>
                  <strong>{sayTarget(b.target, b.control)}</strong>
                  {waiting[b.id] && <em>turn {waiting[b.id]!.hw > waiting[b.id]!.want ? "down" : "up"} to pick it up</em>}
                </button>
              )}
              <Select size="sm" aria-label={`How ${sayTarget(b.target, b.control)} is played`} value={b.mode as Mode} options={MODES} onChange={(mode) => change(b.id, { mode })} />
              <IconButton
                icon="trash-2"
                size="sm"
                label={`Forget ${sayTarget(b.target, b.control)}`}
                onClick={() => {
                  const before = bindings;
                  jamBoard().setBindings(before.filter((x) => x.id !== b.id));
                  useControllers.setState({ note: { text: `Forgot ${sayTarget(b.target, b.control)}.`, undo: before } });
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
