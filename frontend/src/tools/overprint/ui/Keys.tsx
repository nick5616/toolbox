/**
 * Keys: which song is the host, how the others follow it, and every track's own
 * tuning: with its song, as recorded or by hand, and what that does to its tone.
 */
import { useState } from "react";
import { KeyPicker } from "@/blocks/arrangement";
import { TrackName } from "@/blocks/track-name";
import { roleLabel, trackHex, type Print } from "../model";
import { useOverprint, type Session } from "../session";
import s from "./Keys.module.css";
import k from "./Sheet.module.css";

const HOW = [
  { id: "", name: "Meet halfway", line: "Every song gives a little, to where they clash least" },
  { id: "exact", name: "Match the host", line: "Every song moves all the way into the host's key" },
  { id: "close", name: "Close to it", line: "Up to 3 semitones towards the host, where it still sits well" },
  { id: "off", name: "Off", line: "Every song stays in the key it was recorded in" },
];
const signed = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : "0");
const isVoice = (role: string) => role.includes("vocal");

/** The song others follow when none was chosen: the first one playing that has a key. */
export function hostOf(doc: { hostId: string; groups: { id: string; key: string; tracks: { id: string }[] }[] }, print: Pick<Print, "blocks">): string {
  const chosen = doc.groups.find((g) => g.id === doc.hostId && g.key);
  if (chosen) return chosen.id;
  const used = new Set(print.blocks.map((b) => b.source));
  return doc.groups.find((g) => g.key && g.tracks.some((t) => used.has(t.id)))?.id ?? "";
}

/** The semitones a track is really moved. */
export function movedBy(role: string, mix: { key?: string; semitones?: number } | undefined, song: number): number {
  if (mix?.key === "own") return 0;
  if (mix?.key === "hand") return mix.semitones ?? 0;
  return role === "drums" ? 0 : song;
}

export function Keys({ print, session }: { print: Print; session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const [open, setOpen] = useState(false);
  const how = doc.keyMatch || "";
  const follows = how === "exact" || how === "close";
  const lead = hostOf(doc, print);
  const host = follows ? lead : "";
  const song = doc.groups.find((g) => g.id === host);
  const shiftOf = (group: string) => print.shifts.find((x) => x.group === group)?.semitones ?? 0;

  return (
    <>
      <button type="button" className={`${k.mini} ${s.open}`} aria-expanded={open} data-tip="Match every song and track to one key" onClick={() => setOpen(!open)}>
        <b>Keys</b>
        <span>{song ? `all follow ${song.name}, ${song.key}` : how === "off" ? "every song in its own" : print.key ? `songs meet in ${print.key}` : "no key heard yet"}</span>
      </button>
      {open && (
        <div className={k.drawer} role="dialog" aria-label="Keys">
          <div className={k.drawerHead}>
            <h3>Keys</h3>
            <button type="button" className={k.mini} onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
          <div className={s.how}>
            <span className={k.seg} role="radiogroup" aria-label="How songs follow the host's key">
              {HOW.map((x) => (
                <button key={x.id} type="button" role="radio" aria-checked={how === x.id} onClick={() => void session.setKeyMatch(lead, x.id)}>
                  {x.name}
                </button>
              ))}
            </span>
            <small>{HOW.find((x) => x.id === how)?.line}</small>
          </div>
          <div className={s.songs}>
            {doc.groups.map((g) => {
              const by = shiftOf(g.id);
              return (
                <section key={g.id} aria-label={g.name} data-host={g.id === host}>
                  <header>
                    <button type="button" className={s.host} aria-pressed={g.id === host} disabled={!g.key} data-tip={g.id === host ? "The others follow this song" : "Make this the song the others follow"} onClick={() => void session.setKeyMatch(g.id, follows ? how : "exact")}>
                      {g.id === host ? "Host" : "Make host"}
                    </button>
                    <b title={g.name}>{g.name}</b>
                    <KeyPicker value={g.key} label={`Key of ${g.name} as recorded`} onChange={(key) => void session.setSongKey(g.id, key)} />
                    <em>{signed(by)}</em>
                  </header>
                  {g.tracks.map((t) => {
                    const m = print.mix.find((x) => x.source === t.id);
                    const now = movedBy(t.role, m, by);
                    const voice = m?.voice || (isVoice(t.role) ? "keep" : "follow");
                    const tone = m?.tone ?? 0;
                    const label = roleLabel(t.role);
                    const step = (d: number) => session.setMix(t.id, { key: "hand", semitones: Math.max(-12, Math.min(12, now + d)) }, `tune:${t.id}`);
                    return (
                      <div key={t.id} className={s.track} data-own={!!m?.key || !!m?.voice || !!tone} style={{ ["--ink" as string]: trackHex(g, t) }}>
                        <i aria-hidden />
                        <TrackName className={s.name} path={t.path} own={label} />
                        <select
                          aria-label={`How ${label} of ${g.name} is tuned`}
                          value={m?.key || (t.role === "drums" ? "own" : "")}
                          onChange={(e) => session.setMix(t.id, { key: e.target.value, semitones: now })}
                        >
                          {t.role !== "drums" && <option value="">With its song</option>}
                          <option value="own">As recorded</option>
                          <option value="hand">By hand</option>
                        </select>
                        <span className={s.step}>
                          <button type="button" aria-label={`${label} down a semitone`} disabled={now <= -12} onClick={() => step(-1)}>
                            −
                          </button>
                          <output aria-label={`${label}, semitones`}>{signed(now)}</output>
                          <button type="button" aria-label={`${label} up a semitone`} disabled={now >= 12} onClick={() => step(1)}>
                            +
                          </button>
                        </span>
                        <label className={s.hold} data-tip="Formants stay put when the pitch moves, so a voice still sounds like the same person">
                          <input type="checkbox" checked={voice === "keep"} onChange={(e) => session.setMix(t.id, { voice: e.target.checked ? "keep" : "follow" })} />
                          Keep its tone
                        </label>
                        <Tone label={label} value={tone} onChange={(v) => session.setMix(t.id, { tone: v })} />
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}

/** The formants by themselves. A new copy is made for each value, so it goes when she lets go. */
function Tone({ label, value, onChange }: { label: string; value: number; onChange(v: number): void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const v = drag ?? value;
  const done = () => {
    if (drag !== null && drag !== value) onChange(drag);
    setDrag(null);
  };
  return (
    <label className={s.tone} data-tip="Formant shift: a bigger, deeper body to the left, a smaller, brighter one to the right. The notes stay. Double-click for none">
      <span>Formant</span>
      <input type="range" min={-6} max={6} step={0.5} value={v} aria-label={`Formant shift of ${label}`} onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} onDoubleClick={() => { setDrag(null); onChange(0); }} />
      <span>{signed(v)}</span>
    </label>
  );
}
