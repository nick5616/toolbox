/** Everything by hand has a key. */
import {
  activePath,
  blockLocked,
  copyBlock,
  drawBloom,
  editBlock,
  gathering,
  moveBlock,
  removeBlock,
  resting,
  setResting,
  songBars,
  splitBlock,
  toggleLock,
  valueAt,
  DIAL_BLOOM,
} from "./model";
import { crossAt } from "./crossings/cross";
import { dealDare, keepDare, takeBack } from "./dares/deal";
import { openForks } from "./forks/open";
import { linger } from "./ghosts/ghosts";
import { pinPress } from "./pin";
import { knock } from "./preview";
import type { Session } from "./session";
import { useHorizon } from "./store";
import { sceneView, zoomView } from "./ui/geometry";

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable=true]");
const isControl = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("button, a, [role=slider], [role=menuitem], input");

export function handleKey(e: KeyboardEvent, session: Session): void {
  if (e.defaultPrevented || isTyping(e.target)) return;
  const st = useHorizon.getState();
  const key = e.key.toLowerCase();
  const done = () => e.preventDefault();

  if (e.ctrlKey || e.metaKey) {
    if (key === "z") {
      done();
      if (e.shiftKey) st.redo();
      else st.undo();
    } else if (key === "y") {
      done();
      st.redo();
    }
    return;
  }
  if (e.altKey) return;

  const doc = st.doc;
  const blocks = activePath(doc).blocks;
  const block = blocks.find((b) => b.id === st.sel?.block);
  const part = st.sel?.part;
  const bar = Math.floor(session.barNow());
  const bars = songBars(doc);
  const movable = block && !blockLocked(doc, block) && !gathering(doc);

  switch (key) {
    case " ":
      if (isControl(e.target)) return;
      done();
      session.toggle();
      return;
    case "escape":
      done();
      if (st.overlay) st.set({ overlay: null });
      else if (st.forking) {
        session.unhear();
        st.set({ forking: null });
      } else if (st.dare) st.set({ dare: null });
      else if (st.ghostsOpen) st.set({ ghostsOpen: false });
      else if (st.crossingAt !== null) {
        session.unhear();
        st.set({ crossingAt: null });
      }
      else if (session.hearing) session.unhear();
      else if (st.bloomPen) st.set({ bloomPen: false });
      else if (st.redraw) st.set({ redraw: false });
      else if (st.blueprint) st.set({ blueprint: false });
      else if (st.chainFor) st.set({ chainFor: null });
      else st.select(null);
      return;
    case "d":
      // with a stretch in hand, D is "duplicate"
      if (st.sel?.block) break;
      if (e.repeat) return;
      done();
      void dealDare(session);
      return;
    case "z":
      if (!st.dare) return;
      done();
      takeBack();
      return;
    case "k":
      if (!st.dare) return;
      done();
      keepDare();
      return;
    case "b":
      done();
      st.set({ blueprint: !st.blueprint });
      return;
    case "1":
      done();
      st.set({ view: { from: -0.5, to: bars + 0.5 } });
      return;
    case "2":
      done();
      st.set({ view: sceneView(block ? block.bar + block.bars / 2 : bar, bars) });
      return;
    case "+":
    case "=":
    case "-":
      done();
      st.set({ view: zoomView(st.view, (st.view.from + st.view.to) / 2, key === "-" ? 1.4 : 1 / 1.4, bars) });
      return;
    case "home":
      done();
      session.walk(0);
      return;
    case "g":
      if (e.repeat || gathering(doc)) return;
      done();
      void linger(session, block ? block.bar : bar);
      return;
    case "x":
      if (e.repeat || gathering(doc)) return;
      done();
      void crossAt(session, st.playing ? bar : block ? block.bar : bar);
      return;
    case "f":
    case "e":
      if (e.repeat || gathering(doc)) return;
      done();
      openForks(session, block ? block.bar + block.bars : st.playing ? bar + 4 : null, key === "f" ? "forks" : "endings");
      return;
    case "p":
      if (e.repeat) return;
      done();
      pinPress(session);
      return;
    case "r":
      if (gathering(doc)) return;
      done();
      st.set({ redraw: !st.redraw });
      return;
    case "arrowleft":
    case "arrowright": {
      // controls that use arrows of their own keep them
      if (e.target instanceof HTMLElement && e.target.closest("[role=slider], input, [role=group][aria-label=Sounds]")) return;
      done();
      const dir = key === "arrowleft" ? -1 : 1;
      if (movable) {
        st.edit((d) => moveBlock(d, block.id, block.bar + dir * (e.shiftKey ? 0.5 : 1)));
        if (!e.repeat) knock(0.3);
      } else session.walk(bar + dir * 4);
      return;
    }
    case "arrowup":
    case "arrowdown":
      if (!block || (e.target instanceof HTMLElement && e.target.closest("[role=slider], input"))) return;
      done();
      st.edit((d) => editBlock(d, block.id, (b) => ({ ...b, gainDb: Math.max(-30, Math.min(6, b.gainDb + (key === "arrowup" ? 1 : -1))) })));
      return;
  }

  if (!part) return;
  switch (key) {
    case "delete":
    case "backspace":
      if (!movable) return;
      done();
      st.edit((d) => removeBlock(d, block.id));
      st.select({ part, block: null });
      knock(0.8);
      return;
    case "m":
      done();
      st.edit((d) => setResting(d, part, !resting(d, part)));
      return;
    case "s":
      done();
      st.set({ solo: st.solo.includes(part) ? st.solo.filter((x) => x !== part) : [...st.solo, part] });
      return;
    case "l":
      done();
      st.edit((d) => toggleLock(d, part));
      return;
    case "d": {
      if (!block || gathering(doc)) return;
      done();
      const c = copyBlock(doc, block.id);
      st.edit(() => c.doc);
      st.select({ part, block: c.id });
      knock(0.5);
      return;
    }
    case "c":
      if (!block || gathering(doc)) return;
      done();
      st.edit((d) => splitBlock(d, block.id, bar));
      return;
    case "[":
    case "]": {
      const b = blocks.find((x) => x.source === part && bar >= x.bar && bar < x.bar + x.bars) ?? block;
      if (!b) return;
      done();
      const from = Math.max(b.bar, Math.floor(bar / 4) * 4);
      const now = Math.round(valueAt(b.bloom, from - b.bar, DIAL_BLOOM));
      st.edit((d) => drawBloom(d, part, from, from + 4, now + (key === "]" ? 1 : -1)));
      return;
    }
  }
}
