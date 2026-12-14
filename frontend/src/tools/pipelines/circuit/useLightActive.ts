import { useEffect, useState } from "react";
import { useAppWindow } from "@/desktop/window/context";
import { lightActive } from "./ledModel";

/** True while light may move: the window is visible (when in a window) and the page isn't hidden. */
export function useLightActive(): boolean {
  const visible = useAppWindow()?.visible;
  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  useEffect(() => {
    const sync = () => setHidden(document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return lightActive(visible, hidden);
}
