/** A folder held several songs: which one is this piece made of? */
import { useState } from "react";
import { Modal } from "@/components";
import type { Session } from "../session";
import { useHorizon } from "../store";
import s from "./WhichSong.module.css";

export function WhichSong({ session }: { session: Session }) {
  const songs = useHorizon((x) => x.choosing);
  const [find, setFind] = useState("");
  if (!songs) return null;
  const close = () => {
    setFind("");
    useHorizon.getState().set({ choosing: null });
  };
  const shown = songs.filter((x) => x.name.toLowerCase().includes(find.trim().toLowerCase()));
  const take = (paths: string[]) => {
    close();
    void session.add(paths);
  };
  return (
    <Modal title={`${songs.length} songs in that folder. Which one?`} onClose={close} onConfirm={() => shown[0] && take(shown[0].paths)}>
      {songs.length > 8 && <input className={s.find} type="search" value={find} placeholder="Find" aria-label="Find a song" onChange={(e) => setFind(e.target.value)} />}
      <ul className={s.list}>
        {shown.map((x) => (
          <li key={x.paths[0]}>
            <button type="button" onClick={() => take(x.paths)}>
              <span>{x.name}</span>
              <em>{x.paths.length === 1 ? "1 sound" : `${x.paths.length} sounds`}</em>
            </button>
          </li>
        ))}
        {!shown.length && <li>No song like that</li>}
      </ul>
    </Modal>
  );
}
