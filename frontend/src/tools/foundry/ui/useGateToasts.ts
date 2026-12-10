/**
 * Completion toasts (SPEC §13): when an item reaches a gate, gets stuck or finishes and it isn't the one open in the
 * chamber, say so with an "Open item" action. Nothing is announced for what was already there when the tool opened.
 */
import { useEffect } from "react";
import { toast } from "@/components/toast";
import { FoundryStage, type FoundryItem } from "@/lib/api";
import { useFoundry } from "@/foundry/state";
import { useFoundryView } from "@/foundry/viewState";

/** The sentence and tone for an item arriving in a stage, or null when that arrival isn't worth a toast. */
export function arrival(item: FoundryItem): { title: string; tone: "neutral" | "success" | "warn" } | null {
  const name = `${item.id} ${item.title}`.trim();
  switch (item.stage) {
    case FoundryStage.StageSpecReview:
      return { title: `${name}: the spec is ready to review`, tone: "neutral" };
    case FoundryStage.StageYourCheck:
      return { title: `${name}: ready for your check`, tone: "neutral" };
    case FoundryStage.StageReady:
      return { title: `${name}: ready to deploy`, tone: "neutral" };
    case FoundryStage.StageStuck:
      return { title: `${name}: stuck, it needs you`, tone: "warn" };
    case FoundryStage.StageDone:
      return { title: `${name}: done`, tone: "success" };
    default:
      return null;
  }
}

export function openItem(id: string): void {
  const st = useFoundry.getState();
  st.setScreen("forge");
  st.select(id);
  useFoundryView.getState().setChamberOpen(true);
}

function stagesOf(items: Record<string, FoundryItem>): Record<string, FoundryStage> {
  const out: Record<string, FoundryStage> = {};
  for (const [id, it] of Object.entries(items)) out[id] = it.stage;
  return out;
}

export function useGateToasts(): void {
  useEffect(() => {
    let prev: Record<string, FoundryStage> | null = useFoundry.getState().loaded ? stagesOf(useFoundry.getState().items) : null;
    return useFoundry.subscribe((s, p) => {
      if (!s.loaded) return;
      if (prev === null) {
        prev = stagesOf(s.items);
        return;
      }
      if (s.items === p.items) return;
      const before = prev;
      prev = stagesOf(s.items);
      for (const it of Object.values(s.items)) {
        const was = before[it.id];
        if (was === undefined || was === it.stage) continue;
        const a = arrival(it);
        if (!a) continue;
        if (s.selected === it.id && s.screen === "forge") continue; // you are looking at it
        toast({ tone: a.tone, title: a.title, duration: 8000, action: { label: "Open item", onClick: () => openItem(it.id) } });
      }
    });
  }, []);
}
