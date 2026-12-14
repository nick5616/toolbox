import { useCallback, useEffect, useRef, useState } from "react";
import { InboxService, type InboxItem } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { on } from "@/lib/events";

export interface InboxList {
  items: InboxItem[];
  loading: boolean;
  error: string;
  reload: () => void;
}

/**
 * The Inbox's items, newest first. `open` = only those not sorted yet. Reloads
 * when anything changes anywhere (`inbox:changed` reaches every window, the
 * capture popup included).
 */
export function useInboxList(open: boolean): InboxList {
  const [items, setItems] = useState<InboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const seq = useRef(0);

  const reload = useCallback(() => {
    const my = ++seq.current;
    InboxService.List(open).then(
      (list) => {
        if (my !== seq.current) return;
        setItems(list ?? []);
        setError("");
        setLoading(false);
      },
      (e) => {
        if (my !== seq.current) return;
        setError(toAppError(e).message);
        setLoading(false);
      },
    );
  }, [open]);

  useEffect(() => {
    reload();
    const off = on("inbox:changed", reload);
    return () => {
      seq.current++;
      off();
    };
  }, [reload]);

  return { items, loading, error, reload };
}
