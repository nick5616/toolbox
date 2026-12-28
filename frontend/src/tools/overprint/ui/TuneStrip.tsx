/** Over the seats: the songs of the set, and each section's key and tempo. */
import { useCovers } from "@/lib/covers";
import { KEYS, shiftKey } from "@/lib/keys";
import { factor, inkHex, type Section } from "../model";
import { heardIn, songsOf, type SongSpan } from "../songs";
import { clockOf } from "../time";
import { useBed, type Item } from "./bedState";
import { openSong } from "../nextSong";
import { coverOf } from "./usePressPrint";
import { RowName } from "./Journey";
import s from "./Bed.module.css";

const short = (name: string) => name.split(" – ").pop() ?? name;
const bpmText = (v: number) => String(Math.round(v * 10) / 10);

export function SongRow() {
  const { doc, print, px, session, menu, playFrom } = useBed();
  const by = useCovers((x) => x.by);
  const songs = songsOf(doc, print);
  const rename = (x: SongSpan, name: string) => {
    if (!name) return;
    const kept = songs.map((y) => ({ id: y.id === "first" ? `o${Date.now().toString(36)}` : y.id, section: y.section, name: y.id === x.id ? name : y.name }));
    session.setSongs(kept);
  };
  const items = (x: SongSpan, i: number): Item[] => [
    { label: "The song’s name", text: { now: x.name, set: (v) => rename(x, v) } },
    { label: "Play from here", run: () => playFrom(x.bar) },
    { label: "Start the next song after it…", run: () => openSong([...print.sections].filter((y) => y.bar < x.bar + x.bars - 1e-6).pop()?.id ?? "") },
    { label: "Export just this song", run: () => void session.exportSongs(x.id, x.name, { mix: ["wav", "mp3"], stems: true, sourceStems: false, dryStems: false, midi: false, ableton: false }) },
    ...(i > 0 ? [{ label: "Join it with the one before", run: () => session.setSongs(print.songs.filter((y) => y.id !== x.id)) }] : []),
  ];
  return (
    <div className={`${s.row} ${s.seatRow}`} role="group" aria-label="The songs of this set">
      <RowName row="song" label="Song" />
      <div className={s.seats} style={{ width: print.bars * px }}>
        {songs.map((x, i) => {
          const cover = x.groups.map((g) => coverOf(g, by)).find(Boolean);
          return (
            <button
              key={x.id}
              type="button"
              className={`${s.seat} ${s.songSeat}`}
              aria-haspopup="menu"
              data-cover={!!cover}
              style={{ left: x.bar * px, width: Math.max(4, x.bars * px - 2), ["--ink" as string]: x.groups[0] ? inkHex(x.groups[0].ink) : "#888", ...(cover && { ["--cover" as string]: `url("${cover}")` }) }}
              title={`${x.name}: ${x.groups.map((g) => short(g.name)).join(", ")}`}
              onClick={(e) => menu({ x: e.clientX, y: e.clientY }, () => items(x, i), x.name)}
            >
              <span>
                {songs.length > 1 ? `${i + 1}. ` : ""}
                {x.name}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function TuneRows() {
  const { doc, print, px, session, menu } = useBed();
  const legs = clockOf(print).legs;
  const hosts = doc.groups.filter((g) => g.key);
  const sheetHost = hosts.find((g) => g.id === doc.hostId) ?? heardIn(doc, print, 0, print.bars).find((g) => g.key);
  const tuneAt = (sec: Section) => print.tunes.find((t) => t.section === sec.id);
  const bpmAt = (sec: Section) => {
    const v = legs.filter((l) => l.bar < sec.bar + sec.bars - 1e-6 && l.bar + l.bars > sec.bar + 1e-6);
    return [v[0]?.bpm ?? print.bpm, v[v.length - 1]?.bpm ?? print.bpm] as const;
  };

  const keyItems = (sec: Section): Item[] => {
    const now = session.doc.prints.find((p) => p.id === print.id)?.tunes.find((t) => t.section === sec.id);
    const set = (change: { host?: string; key?: string; match?: string }) => session.setTune(sec.id, change);
    const own = (g: (typeof hosts)[number]) => bpmText(g.grid.bpm * factor(g.grid.bpm, print.bpm));
    const home = print.key || sheetHost?.key || "";
    return [
      { label: `As the rest of the print${home ? ` (${home})` : ""}`, checked: !now?.host && !now?.key, run: () => set({ host: "", key: "", match: "" }) },
      ...hosts.map((g) => ({ label: `${short(g.name)} leads: ${g.key}${g.grid.bpm > 0 ? `, ${own(g)} BPM` : ""}`, checked: now?.host === g.id, run: () => void session.lead(sec.id, g.id) })),
      { label: "Whoever sings here leads", run: () => void session.lead(sec.id, "sings") },
      {
        label: "On every section",
        sub: [
          { label: "Whoever sings leads: their key, their drums’ tempo", run: () => void session.lead("", "sings") },
          { label: "Give them all back to the print", run: () => void session.lead("", "") },
        ],
      },
      { label: "Only the key of", sub: hosts.map((g) => ({ label: `${short(g.name)} (${g.key})`, run: () => set({ host: g.id, key: "" }) })) },
      ...(home ? [{ label: "Lift it or drop it", sub: [1, 2, 3, 5, -1, -2, -3].map((n) => ({ label: `${n > 0 ? `Up ${n}` : `Down ${-n}`} (${shiftKey(home, n)})`, checked: now?.key === shiftKey(home, n), run: () => set({ key: shiftKey(home, n), host: "" }) })) }] : []),
      { label: "Any key", sub: KEYS.map((k) => ({ label: k, checked: now?.key === k, run: () => set({ key: k, host: "" }) })) },
      {
        label: "How the others follow",
        sub: (
          [
            ["", "As on the whole print"],
            ["close", "Close: only as far as it needs"],
            ["exact", "Exactly the same notes"],
            ["off", "Not at all: as recorded"],
          ] as const
        ).map(([id, label]) => ({ label, checked: (now?.match ?? "") === id, run: () => set({ match: id }) })),
      },
    ];
  };

  const tempoItems = (sec: Section): Item[] => {
    const now = session.doc.prints.find((p) => p.id === print.id)?.tunes.find((t) => t.section === sec.id);
    const own = now?.bpm || print.bpm;
    const set = (bpm: number, key = "") => session.setTune(sec.id, { bpm: Math.abs(bpm - print.bpm) < 0.01 ? 0 : Math.round(bpm * 100) / 100, glide: false }, key);
    const before = print.sections[print.sections.indexOf(sec) - 1] ?? sec;
    const moves = before !== sec && Math.abs(bpmAt(before)[0] - own) > 0.05;
    const here = heardIn(doc, print, sec.bar, sec.bar + sec.bars).filter((g) => g.grid.bpm > 0);
    return [
      { label: `As the rest of the print (${bpmText(print.bpm)})`, checked: !now?.bpm && !now?.glide, run: () => set(print.bpm) },
      { label: "Tempo", slide: { now: own, min: Math.max(40, Math.round(print.bpm * 0.6)), max: Math.min(260, Math.round(print.bpm * 1.5)), step: 0.5, said: (v) => `${bpmText(v)} BPM`, set: (v) => set(v, `tune:${sec.id}`) } },
      ...here.map((g) => {
        const v = g.grid.bpm * factor(g.grid.bpm, print.bpm);
        return { label: `${short(g.name)}’s own (${bpmText(v)})`, checked: Math.abs(own - v) < 0.06, run: () => set(v) };
      }),
      ...(moves
        ? [
            {
              label: "How it gets here",
              sub: [0, 1, 2, 4, 8].filter((n) => n <= before.bars).map((n) => ({ label: n ? `Leans over in the ${n === 1 ? "last bar" : `last ${n} bars`} of ${before.name}` : "At once", checked: (now?.ease ?? 0) === n, run: () => session.setTune(sec.id, { ease: n }) })),
            },
          ]
        : []),
      { label: "Glide from the one before to the one after", checked: !!now?.glide, run: () => session.setTune(sec.id, { glide: !now?.glide, bpm: 0 }) },
    ];
  };

  const row = (label: string, cell: (sec: Section) => { text: string; own: boolean; tint: string; said: string }, items: (sec: Section) => Item[]) => (
    <div className={`${s.row} ${s.seatRow}`} role="group" aria-label={`${label}, section by section`}>
      <RowName row={label === "Tempo" ? "tempo" : "key"} label={label} />
      <div className={s.seats} style={{ width: print.bars * px }}>
        {print.sections.map((sec) => {
          const c = cell(sec);
          return (
            <button
              key={sec.id}
              type="button"
              className={`${s.seat} ${s.tuneSeat}`}
              data-own={c.own}
              aria-haspopup="menu"
              style={{ left: sec.bar * px, width: Math.max(4, sec.bars * px - 2), ["--ink" as string]: c.tint }}
              title={`${sec.name}: ${c.said}`}
              aria-label={`${sec.name}, ${label.toLowerCase()}: ${c.said}. Change it`}
              onClick={(e) => menu({ x: e.clientX, y: e.clientY }, () => items(sec), `${sec.name}: ${label.toLowerCase()}`)}
            >
              <span>{c.text}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <>
      {hosts.length > 0 &&
        row(
          "Key & host",
          (sec) => {
            const t = tuneAt(sec);
            const host = hosts.find((g) => g.id === t?.host);
            const key = t?.key || host?.key || print.key || sheetHost?.key || "";
            return { text: host ? `${key} · ${short(host.name)}` : key || "–", own: !!(t?.host || t?.key || t?.match), tint: host ? inkHex(host.ink) : "#8d5fc0", said: host ? `${key}, ${host.name} hosts` : t?.key ? key : `${key || "no key"}, as the rest` };
          },
          keyItems,
        )}
      {row(
        "Tempo",
        (sec) => {
          const [a, z] = bpmAt(sec);
          const t = tuneAt(sec);
          const text = Math.abs(a - z) > 0.05 ? `${Math.round(a)} → ${Math.round(z)}` : bpmText(a);
          return { text, own: !!(t?.bpm || t?.glide), tint: "#ff7426", said: `${text} BPM${t?.bpm || t?.glide ? "" : ", as the rest"}` };
        },
        tempoItems,
      )}
    </>
  );
}
