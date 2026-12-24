/** What comes in next: drop songs, see them get ready, bring one in over a few bars. */
import { FromLibraryButton } from "@/blocks/library-picker";
import { Button, IconButton, SegmentedControl } from "@/components";
import { FilesService } from "@/lib/api";
import { useState } from "react";
import { AUDIO_EXTS, jamBoard, useJam } from "../store";
import { mix, useMix } from "./board";
import s from "./mix.module.css";

const SWAP_KEY = "jam.swap";

export function Queue({ dropId }: { dropId: string }) {
  const queue = useMix((m) => m.queue);
  const [bars, setBars] = useState("8");
  const [swap, setSwap] = useState(() => window.localStorage.getItem(SWAP_KEY) !== "off");
  const streams = useMix((m) => m.streams);
  useMix((m) => m.leaving);
  useJam((j) => j.channels);
  const out = streams.find((x) => x.id === jamBoard().longest())?.name ?? "";
  const choose = async () => {
    try {
      const paths = (await FilesService.PickWith("Choose songs or stems", AUDIO_EXTS.map((x) => `.${x}`), true)) ?? [];
      if (paths.length) mix.queueSongs(paths);
    } catch {
      // closing the chooser is not a mistake
    }
  };
  return (
    <aside className={s.queue} aria-label="Next songs" id={dropId} data-file-drop-target="">
      <h3>Next</h3>
      <ol>
        {queue.map((q) => (
          <li key={q.id} data-ready={q.ready || undefined}>
            <span title={q.name}>{q.name}</span>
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
      <SegmentedControl
        aria-label="How slowly the next song comes in"
        value={bars}
        onChange={setBars}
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
      <div className={s.queueAdd}>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => void choose()}>
          Add songs
        </Button>
        <FromLibraryButton onPick={(p) => mix.queueSongs(p)} exts={AUDIO_EXTS} multiple />
      </div>
    </aside>
  );
}
