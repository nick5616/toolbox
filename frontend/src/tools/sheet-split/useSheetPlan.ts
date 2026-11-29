import { useEffect, useRef, useState } from "react";
import { SheetSplitService, type SheetPagePlan, type SheetPlan, type SheetSplitOptions } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { detectKey } from "./options";

const DELAY_MS = 400;

export interface SheetPlanState {
  sheet: SheetPlan | null;
  page: SheetPagePlan | null;
  /** The sheet (first look) is being analysed. */
  loading: boolean;
  /** A page other than the first is being analysed. */
  pageLoading: boolean;
  error: string;
}

/**
 * The preview's data: `Analyze` for the sheet (debounced), `AnalyzePage` for the
 * page on screen (cached per sheet + detection settings). Edits are never sent:
 * the plan is the base the edits' cell numbers refer to.
 */
export function useSheetPlan(path: string, pageNo: number, opts: SheetSplitOptions): SheetPlanState {
  const key = `${path}|${detectKey(opts)}`;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const cache = useRef(new Map<string, SheetPagePlan>());
  const [sheet, setSheet] = useState<{ key: string; plan: SheetPlan | null; error: string } | null>(null);
  const [pageResult, setPageResult] = useState<{ id: string; plan: SheetPagePlan | null; error: string } | null>(null);

  useEffect(() => {
    cache.current = new Map();
    if (!path) return;
    let cancelled = false;
    const t = setTimeout(() => {
      SheetSplitService.Analyze(path, { ...optsRef.current, edits: null })
        .then((plan) => {
          if (cancelled) return;
          cache.current.set(`${key}|${plan.first.page}`, plan.first);
          setSheet({ key, plan, error: "" });
        })
        .catch((e: unknown) => !cancelled && setSheet({ key, plan: null, error: toAppError(e).message }));
    }, DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [key, path]);

  const ready = sheet !== null && sheet.key === key && sheet.plan !== null ? sheet.plan : null;
  const pageId = `${key}|${pageNo}`;
  const cached = ready ? cache.current.get(pageId) : undefined;

  useEffect(() => {
    if (!ready || cache.current.has(pageId)) return;
    let cancelled = false;
    SheetSplitService.AnalyzePage(path, pageNo, { ...optsRef.current, edits: null })
      .then((plan) => {
        cache.current.set(pageId, plan);
        if (!cancelled) setPageResult({ id: pageId, plan, error: "" });
      })
      .catch((e: unknown) => !cancelled && setPageResult({ id: pageId, plan: null, error: toAppError(e).message }));
    return () => {
      cancelled = true;
    };
  }, [ready, pageId, path, pageNo]);

  const fresh = sheet !== null && sheet.key === key;
  const fromPageCall = pageResult !== null && pageResult.id === pageId ? pageResult : null;
  const page = cached ?? fromPageCall?.plan ?? null;
  const error = (fresh ? sheet.error : "") || fromPageCall?.error || "";
  return {
    sheet: ready,
    page,
    loading: path !== "" && !fresh,
    pageLoading: ready !== null && page === null && error === "",
    error,
  };
}
