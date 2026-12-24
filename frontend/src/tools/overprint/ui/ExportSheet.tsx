/** What to write: the mix, stems, MIDI and the print itself as a picture. */
import { useState } from "react";
import { LiveSetChoice } from "@/blocks/live-set/LiveSetChoice";
import { Button, Modal } from "@/components";
import { songsOf } from "../songs";
import { usePressPrint } from "./usePressPrint";
import { PAPER, SHEET } from "./paper";
import { openPrint, useOverprint, type Session } from "../session";
import { pullSheet } from "./press";
import s from "./Overprint.module.css";

const WIDTH = 2400;

const png = (c: HTMLCanvasElement) => c.toDataURL("image/png").split(",")[1] ?? "";

function cover(sheet: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 3000;
  const g = c.getContext("2d")!;
  g.fillStyle = PAPER;
  g.fillRect(0, 0, 3000, 3000);
  const h = 2880;
  g.drawImage(sheet, (3000 - h / SHEET) / 2, 60, h / SHEET, h);
  return c;
}

export function ExportSheet({ session, onClose, onClip }: { session: Session; onClose(): void; onClip(): void }) {
  const doc = useOverprint((x) => x.history.present);
  const studies = useOverprint((x) => x.studies);
  const print = openPrint(doc);
  const [name, setName] = useState(print?.name ?? "");
  const [mix, setMix] = useState<string[]>(["wav"]);
  const [on, setOn] = useState({ stems: true, sourceStems: false, dryStems: false, midi: true, picture: true });
  // null until she ticks or unticks it: on once there is a set to fill
  const [ableton, setAbleton] = useState<boolean | null>(null);
  const [apart, setApart] = useState(false);
  const pp = usePressPrint(doc, print, studies);
  if (!print || !pp) return null;

  const tick = (label: string, checked: boolean, set: (v: boolean) => void) => (
    <label>
      <input type="checkbox" checked={checked} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );

  const songs = songsOf(doc, print);
  const go = () => {
    if (apart && songs.length > 1) {
      void session.exportSongs("", name.trim() || print.name, { mix, stems: on.stems, sourceStems: on.sourceStems, dryStems: on.dryStems, midi: on.midi, ableton: !!ableton });
      return onClose();
    }
    const pictures: { kind: "print" | "cover"; data: string }[] = [];
    if (on.picture && pp.groups.length) {
      const sheet = pullSheet(pp, WIDTH);
      pictures.push({ kind: "print", data: png(sheet) }, { kind: "cover", data: png(cover(sheet)) });
    }
    void session.exportPrint(name.trim() || print.name, { mix, stems: on.stems, sourceStems: on.sourceStems, dryStems: on.dryStems, midi: on.midi, ableton: !!ableton }, pictures);
    onClose();
  };

  return (
    <Modal title="Export this print" confirmLabel="Export" confirmDisabled={!mix.length && !on.stems && !ableton} onConfirm={go} onClose={onClose}>
      <div className={s.checks}>
        <label>
          Name
          <input className={s.field} style={{ flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {songs.length > 1 && tick(`The ${songs.length} songs as files of their own, numbered`, apart, setApart)}
        {["wav", "flac", "mp3"].map((f) => (
          <label key={f}>
            <input type="checkbox" checked={mix.includes(f)} onChange={(e) => setMix(e.target.checked ? [...mix, f] : mix.filter((x) => x !== f))} />
            Mix as {f.toUpperCase()}
          </label>
        ))}
        {tick("Stems of the new mix", on.stems, (v) => setOn({ ...on, stems: v }))}
        {tick("Each source part on its own track", on.sourceStems, (v) => setOn({ ...on, sourceStems: v }))}
        {tick("Dry stems (no effects)", on.dryStems, (v) => setOn({ ...on, dryStems: v }))}
        {tick("MIDI: tempo map and markers", on.midi, (v) => setOn({ ...on, midi: v }))}
        <LiveSetChoice on={ableton} onChange={setAbleton} />
        {tick("The print as a picture, and a square cover", on.picture, (v) => setOn({ ...on, picture: v }))}
        <Button size="sm" icon="film" onClick={onClip}>
          Make a clip of it instead…
        </Button>
      </div>
    </Modal>
  );
}
