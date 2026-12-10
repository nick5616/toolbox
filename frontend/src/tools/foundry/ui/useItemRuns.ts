import { useCallback, useEffect, useRef, useState } from "react";
import { FoundryService, type FoundryRunRecord } from "@/lib/api";
import { on } from "@/lib/events";
import { upsertRun } from "@/foundry/term/runs";

/**
 * The item's run records. A foundry:run event for this item updates the list
 * at once and schedules one debounced re-read, so ids and totals stay exact.
 */
export function useItemRuns(itemId: string): { runs: FoundryRunRecord[]; loaded: boolean; error: string; refresh: () => void } {
  const [runs, setRuns] = useState<FoundryRunRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const seq = useRef(0);

  const refresh = useCallback(() => {
    const mine = ++seq.current;
    FoundryService.Runs(itemId)
      .then((r) => {
        if (mine !== seq.current) return;
        setRuns(r ?? []);
        setError("");
        setLoaded(true);
      })
      .catch((e: unknown) => {
        if (mine !== seq.current) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoaded(true);
      });
  }, [itemId]);

  useEffect(() => {
    setRuns([]);
    setLoaded(false);
    refresh();
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = on("foundry:run", (r) => {
      if (r.itemId !== itemId) return;
      setRuns((cur) => upsertRun(cur, r));
      clearTimeout(t);
      t = setTimeout(refresh, 600);
    });
    return () => {
      off();
      clearTimeout(t);
      seq.current++;
    };
  }, [itemId, refresh]);

  return { runs, loaded, error, refresh };
}
