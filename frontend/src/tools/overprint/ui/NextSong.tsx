/**
 * The next song of the set: who carries on from the one before, who joins, how
 * long, how fast and whose key. It is laid down joined to what is there.
 */
import { useEffect, useState } from "react";
import type { Document, NextSongOffer } from "@bindings/modules/overprint/models";
import { OverprintService } from "@/lib/api";
import { useCovers } from "@/lib/covers";
import { useWindowKey } from "@/lib/shortcuts";
import { factor, inkHex, type Group, type Print } from "../model";
import { closeNext } from "../next";
import { useNextSong } from "../nextSong";
import { useOverprint, type Session } from "../session";
import { songsOf } from "../songs";
import { coverOf } from "./usePressPrint";
import s from "./WhatsNext.module.css";
import n from "./NextSong.module.css";

const close = () => useNextSong.setState({ after: null });

const short = (name: string) => name.split(" – ").pop() ?? name;

export function NextSong({ print, session }: { print: Print; session: Session }) {
  const after = useNextSong((x) => x.after);
  const doc = useOverprint((x) => x.history.present);
  const laying = useOverprint((x) => x.thinking === "song");
  const [offer, setOffer] = useState<NextSongOffer | null>(null);
  const [keep, setKeep] = useState<string[]>([]);
  const [bring, setBring] = useState<string[]>([]);
  const [minutes, setMinutes] = useState(3);
  const [bpm, setBpm] = useState(0);
  const [host, setHost] = useState("");
  const [find, setFind] = useState("");
  const [problem, setProblem] = useState("");
  const by = useCovers((x) => x.by);

  useEffect(() => {
    if (after === null) return;
    closeNext(session);
    let live = true;
    OverprintService.OfferSong(session.doc as unknown as Document, print.id, after).then(
      (o) => {
        if (!live) return;
        setOffer(o);
        setKeep(o.playing ?? []);
        setBring((o.bring ?? []).slice(0, 1));
        setBpm(0);
        setHost("");
        setProblem("");
      },
      () => live && setProblem("Couldn't look at what's playing there"),
    );
    return () => {
      live = false;
    };
    // asked again for another place, not for every edit
  }, [after, print.id, session]);
  useWindowKey("keydown", (e) => e.key === "Escape" && (e.target as HTMLElement).tagName !== "INPUT" && close(), { when: after !== null });
  if (after === null) return null;

  const songs = songsOf(doc, print);
  const group = (id: string) => doc.groups.find((g) => g.id === id);
  const playing = (offer?.playing ?? []).flatMap((id) => group(id) ?? []);
  const others = (offer?.bring ?? []).flatMap((id) => group(id) ?? []);
  const shown = others.filter((g) => g.name.toLowerCase().includes(find.trim().toLowerCase()));
  const chosen = [...keep, ...bring].flatMap((id) => group(id) ?? []);
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const own = (g: Group) => g.grid.bpm * factor(g.grid.bpm, print.bpm);

  const pick = (g: Group, on: boolean, set: () => void, note: string) => {
    const cover = coverOf(g, by);
    return (
      <li key={g.id}>
        <button type="button" className={n.pick} aria-pressed={on} onClick={set} style={{ ["--ink" as string]: inkHex(g.ink) }}>
          {cover ? <img src={cover} alt="" /> : <i aria-hidden />}
          <span>
            <b>{short(g.name)}</b>
            <small>{note}</small>
          </span>
          <em aria-hidden>{on ? "✓" : "+"}</em>
        </button>
      </li>
    );
  };
  const facts = (g: Group) => [g.grid.bpm > 0 ? `${Math.round(own(g))} BPM` : "", g.key].filter(Boolean).join(" · ");

  return (
    <aside className={s.panel} aria-label="The next song">
      <header className={s.head}>
        <h3>Next song</h3>
        <button type="button" className={s.close} aria-label="Close" title="Close (Esc)" onClick={close}>
          ✕
        </button>
      </header>
      <p className={s.hint}>
        Song {songs.length + 1} of this set. Whoever carries on is still playing when it starts, so one song grows into the next.
      </p>
      {problem && <p className={s.hint}>{problem}</p>}
      {playing.length > 0 && (
        <section className={n.part}>
          <h4>Carry on</h4>
          <ul>{playing.map((g) => pick(g, keep.includes(g.id), () => setKeep(flip(keep, g.id)), facts(g)))}</ul>
        </section>
      )}
      <section className={n.part}>
        <h4>Bring in</h4>
        {others.length > 8 && <input className={n.find} type="search" value={find} placeholder={`Find in ${others.length}`} aria-label="Find a song" onChange={(e) => setFind(e.target.value)} />}
        <ul className={n.long}>{shown.map((g) => pick(g, bring.includes(g.id), () => setBring(flip(bring, g.id)), facts(g)))}</ul>
        {!others.length && offer && <p className={s.hint}>Every song on the sheet is already playing. Add more under Songs.</p>}
      </section>
      <section className={n.part}>
        <h4>What it’s like</h4>
        <label className={n.dial}>
          <span>Length</span>
          <input type="range" min={1} max={8} step={0.5} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
          <b>{Math.floor(minutes)}:{minutes % 1 ? "30" : "00"}</b>
        </label>
        <label className={n.dial}>
          <span>Tempo</span>
          <select value={bpm} onChange={(e) => setBpm(Number(e.target.value))}>
            <option value={0}>As it is now ({Math.round(print.bpm * 10) / 10})</option>
            {chosen
              .filter((g) => g.grid.bpm > 0)
              .map((g) => (
                <option key={g.id} value={Math.round(own(g) * 100) / 100}>
                  {short(g.name)}’s own ({Math.round(own(g) * 10) / 10})
                </option>
              ))}
            <option value={Math.round(print.bpm * 1.06 * 100) / 100}>A little faster ({Math.round(print.bpm * 1.06)})</option>
            <option value={Math.round(print.bpm * 0.94 * 100) / 100}>A little slower ({Math.round(print.bpm * 0.94)})</option>
          </select>
        </label>
        <label className={n.dial}>
          <span>Key</span>
          <select value={host} onChange={(e) => setHost(e.target.value)}>
            <option value="">As it is now{print.key ? ` (${print.key})` : ""}</option>
            {chosen
              .filter((g) => g.key)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {short(g.name)} hosts ({g.key})
                </option>
              ))}
          </select>
        </label>
      </section>
      <footer className={s.foot}>
        <button
          type="button"
          className={s.lay}
          disabled={laying || !chosen.length}
          onClick={() => void session.nextSong({ after, keep, bring, minutes, bpm, host, seed: 1 + Math.floor(Math.random() * 1e9) }).then((ok) => ok && close())}
        >
          {laying ? "Making it…" : "Start it"}
        </button>
        <span className={s.hint}>{chosen.length ? chosen.map((g) => short(g.name)).join(" + ") : "Tick at least one song"}</span>
      </footer>
    </aside>
  );
}
