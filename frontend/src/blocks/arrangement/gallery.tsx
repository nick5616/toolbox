/**
 * Dev only: the blueprint on generated scores. Served by Vite at
 * /src/blocks/arrangement/gallery.html?set=normal&theme=light&sel=b2
 */
import * as React from "react";
import { createRoot } from "react-dom/client";
import "@/styles/index.css";
import { Blueprint } from "./Blueprint";
import { TransportBar } from "./TransportBar";
import { useLanePlayer } from "./player";
import { fitView } from "./geometry";
import { big, normal, tiny } from "./scores";
import type { Block } from "./model";

const q = new URLSearchParams(location.search);
document.documentElement.dataset.theme = q.get("theme") ?? "dark";
const demo = q.get("set") === "big" ? big() : q.get("set") === "tiny" ? tiny() : normal();

function Page() {
  const [score, setScore] = React.useState(demo.score);
  const [selection, setSelection] = React.useState<string[]>((q.get("sel") ?? "").split(",").filter(Boolean));
  const [view, setView] = React.useState(fitView(demo.score.bars));
  const [locked, setLocked] = React.useState(demo.locked);
  const [head, setHead] = React.useState(10.5);
  const player = useLanePlayer();
  React.useEffect(() => player.seek(10.5), [player]);
  return (
    <div style={{ position: "fixed", inset: 0, display: "flex", flexDirection: "column" }}>
      <TransportBar player={player} bars={score.bars} tempoBpm={score.tempoBpm} musicalKey={score.key} onTempo={(tempoBpm) => setScore((s) => ({ ...s, tempoBpm }))} onKey={(key) => setScore((s) => ({ ...s, key }))} />
      <div style={{ flex: 1, minHeight: 0 }}>
        <Blueprint
          score={score}
          bodies={demo.bodies}
          selection={selection}
          onSelect={setSelection}
          onChange={(blocks: Block[]) => setScore((s) => ({ ...s, blocks }))}
          playheadBar={head}
          onSeek={(bar) => {
            setHead(bar);
            player.seek(bar);
          }}
          locked={locked}
          onLock={(ids, on) => setLocked((l) => (on ? [...l, ...ids] : l.filter((x) => !ids.includes(x))))}
          view={view}
          onView={setView}
          breaks={demo.breaks}
        />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
