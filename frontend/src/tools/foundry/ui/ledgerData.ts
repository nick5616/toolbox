import { useEffect, useState } from "react";
import { FoundryService, type FoundryLedgerQuery, type FoundryLedgerRow } from "@/lib/api";
import { toAppError } from "@/lib/errors";

export interface LedgerData {
  rows: FoundryLedgerRow[];
  totals: FoundryLedgerRow;
}

export interface LedgerState {
  data: LedgerData | null;
  loading: boolean;
  error: string;
}

const same = (a: FoundryLedgerQuery | null, b: FoundryLedgerQuery | null) => JSON.stringify(a) === JSON.stringify(b);

/** Loads one ledger answer; reloads when the query changes. A null query loads nothing. */
export function useLedger(q: FoundryLedgerQuery | null): LedgerState {
  const [key, setKey] = useState<FoundryLedgerQuery | null>(null);
  const [state, setState] = useState<LedgerState>({ data: null, loading: q !== null, error: "" });
  const qs = JSON.stringify(q);
  useEffect(() => {
    if (!q) return;
    let live = true;
    setState((s) => ({ ...s, loading: true, error: "" }));
    FoundryService.Ledger(q).then(
      (l) => {
        if (!live) return;
        setKey(q);
        setState({ data: { rows: l.rows ?? [], totals: l.totals }, loading: false, error: "" });
      },
      (e: unknown) => {
        if (live) setState({ data: null, loading: false, error: toAppError(e).message });
      },
    );
    return () => {
      live = false;
    };
    // q is compared by value (qs).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qs]);
  // Data of an older query is never shown as the new one's.
  return same(key, q) ? state : { data: null, loading: q !== null && state.error === "", error: state.error };
}
