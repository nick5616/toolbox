/** What comes in next: drop songs, see them get ready, bring one in over a few bars. */
import { FromLibraryButton } from "@/blocks/library-picker";
import { Button, IconButton, SegmentedControl } from "@/components";
import { FilesService } from "@/lib/api";
import { chooseFolder } from "@/lib/gather";
import { useState } from "react";
import { AUDIO_EXTS, BARS_KEY, jamBoard, useJam } from "../store";
import { KeepGoing } from "./KeepGoing";
import { mix, useMix } from "./board";
import { forget, useEarlier } from "./earlier";
import s from "./mix.module.css";
import { Thumb } from "./Thumb";

const SWAP_KEY = "jam.swap";

export function Queue({ dropId }: { dropId: string }) {
  const queue = useMix((m) => m.queue);
  const [bars, setBars] = useState(() => window.localStorage.getItem(BARS_KEY) ?? "8");
  const [swap, setSwap] = useState(() => window.localStorage.getItem(SWAP_KEY) !== "off");
  const streams = useMix((m) => m.streams);
  useMix((m) => m.leaving);
  const silent = streams.filter((x) => x.muted).length ? jamBoard().stopped() : [];
  const channels = useJam((j) => j.channels);
  const all = useEarlier((x) => x.list);
  const [find, setFind] = useState("");
  const here = new Set([...channels.map((c) => c.path), ...queue.flatMap((q) => q.paths)]);
  const earlier = all.filter((x) => !x.paths.some((p) => here.has(p)) && x.name.toLowerCase().includes(find.trim().toLowerCase()));
  const out = streams.find((x) => x.id === jamBoard().longest())?.name ?? "";
  const choose = async () => {
    try {
      const paths = (await FilesService.PickWith("Choose songs or stems", AUDIO_EXTS.map((x) => `.${x}`), true)) ?? [];
      if (paths.length) void mix.queueSongs(paths);
    } catch {
      // closing the chooser is not a mistake
    }
  };
  return (
    <aside className={s.queue} aria-label="Next songs" id={dropId} data-file-drop-target="">
      <h3>Next</h3>
      <KeepGoing />
      <ol>
        {queue.map((q) => (
          <li key={q.id} data-ready={q.ready || undefined}>
            <span title={q.name}>
              <Thumb files={q.paths} />
              {q.name}
            </span>
            <IconButton icon="x" size="sm" variant="ghost" label={`Take ${q.name} out of the queue`} onClick={() => mix.unqueue(q.id)} />
            {q.ready ? (
              <button type="button" onClick={() => mix.bringIn(q.id, Number(bars), swap)}>
                {bars === "0" ? "Drop in" : `Bring in over ${bars} bars`}
              </button>
            ) : (
              <em role="status">Getting ready</em>
            )}
          </li>
        ))}
        {!queue.length && <li className={s.none}>Drop songs here</li>}
      </ol>
      {(earlier.length > 0 || find) && (
        <section className={s.earlier} aria-label="Your songs">
          <h4>Your songs</h4>
          {(all.length > 8 || find) && <input type="search" value={find} placeholder={`Find in ${all.length}`} aria-label="Find a song" onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />}
          <ul>
            {earlier.map((x) => (
              <li key={x.paths[0]}>
                <button type="button" title={`Get ${x.name} ready`} onClick={() => void mix.queueSongs(x.paths)}>
                  <Thumb files={x.paths} />
                  <i aria-hidden="true">+</i>
                  <span>{x.name}</span>
                </button>
                <IconButton icon="x" size="sm" variant="ghost" label={`Forget ${x.name}`} onClick={() => forget(x)} />
              </li>
            ))}
            {!earlier.length && <li className={s.nothing}>No song like that</li>}
          </ul>
        </section>
      )}
      <SegmentedControl
        aria-label="How slowly the next song comes in"
        value={bars}
        onChange={(v) => {
          setBars(v);
          window.localStorage.setItem(BARS_KEY, v);
        }}
        options={[
          { value: "0", label: "Now" },
          { value: "4", label: "4" },
          { value: "8", label: "8" },
          { value: "16", label: "16" },
        ]}
      />
      <label className={s.swap} title="The song that has been playing longest fades out as the new one rises, then leaves. Grab its fader to keep it">
        <input
          type="checkbox"
          checked={swap}
          onChange={(e) => {
            setSwap(e.target.checked);
            window.localStorage.setItem(SWAP_KEY, e.target.checked ? "on" : "off");
          }}
        />
        <span>
          Longest one leaves
          {swap && out && <em>{out}</em>}
        </span>
      </label>
      {silent.length > 0 && (
        <button type="button" className={s.clear} title="Takes the songs you stopped off the stage. They can be put back" onClick={() => mix.clearStreams(silent)}>
          Clear {silent.length} stopped
        </button>
      )}
      <div className={s.queueAdd}>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => void choose()}>
          Add songs
        </Button>
        <Button size="sm" variant="ghost" icon="folder-open" data-tip="Every song in a folder, however deep" onClick={() => void chooseFolder("Add a folder of songs or stems").then((d) => (d ? mix.queueSongs([d]) : undefined))}>
          Folder
        </Button>
        <FromLibraryButton onPick={(p) => void mix.queueSongs(p)} exts={AUDIO_EXTS} multiple />
      </div>
    </aside>
  );
}
