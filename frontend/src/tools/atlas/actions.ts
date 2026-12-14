import { useEffect, useState } from "react";
import { toast } from "@/components";
import type { AtlasModel } from "@/atlas/model";
import { LibraryService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { openTool } from "@/lib/openTool";
import { useModules } from "@/state/modules";

/** What opening a node does, in words (the Open button's tooltip). */
export function openLabel(m: AtlasModel, i: number): { label: string; tip: string } {
  switch (m.kind[i]) {
    case 0:
      return { label: "Open note", tip: "Open this note in Notebook" };
    case 1:
      return { label: "Open project", tip: "Open this project in Workbench" };
    case 3:
      return { label: "Open tool", tip: "Open this tool" };
    case 4:
      return { label: "Open pipeline", tip: "Open Pipelines" };
    case 5:
      return { label: "Show its notes", tip: "Show this tag's notes around it" };
    default:
      return { label: "Open file", tip: "Open this file in its default app" };
  }
}

/** Opens the thing a node stands for. Tags have nothing to open: the caller shows their neighbourhood. */
export async function openNode(m: AtlasModel, i: number): Promise<void> {
  const ref = m.refs[i]!;
  const need = (id: string, name: string): boolean => {
    if (useModules.getState().byId[id]) return true;
    toast({ title: `${name} isn't available`, tone: "warn" });
    return false;
  };
  try {
    switch (m.kind[i]) {
      case 0:
        if (need("notes", "Notebook")) await openTool("notes", [m.paths[i]!]);
        return;
      case 1:
        if (need("workbench", "Workbench")) await openTool("workbench", [], { project: { id: ref } });
        return;
      case 3:
        if (need(ref, m.labels[i]!)) await openTool(ref);
        return;
      case 4:
        if (need("pipelines", "Pipelines")) await openTool("pipelines", [], { project: { id: ref } });
        return;
      case 5:
        return;
      default: {
        const path = m.paths[i]!;
        const detail = await LibraryService.Detail(path);
        const id = detail?.output?.id ?? "";
        if (id) await LibraryService.Open(id);
        else await LibraryService.RevealPath(path);
      }
    }
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
  }
}

/** The library output id of a file Toolbox wrote ("" when it isn't one), so Open works on it. */
export function useOutputId(path: string): string {
  const [id, setId] = useState("");
  useEffect(() => {
    setId("");
    if (path === "") return;
    let live = true;
    LibraryService.Detail(path)
      .then((d) => live && setId(d?.output?.id ?? ""))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [path]);
  return id;
}
