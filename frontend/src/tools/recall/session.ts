import { create } from "zustand";
import { RecallService, type RecallAnswer, type RecallScope } from "@/lib/api";
import { toAppError } from "@/lib/errors";

/**
 * Recall keeps no conversation: each question is asked on its own (the model
 * sees only the passages, never earlier answers). The turns on screen live
 * here only so they survive switching tools; closing the app forgets them.
 */
export interface Turn {
  id: string;
  question: string;
  scope: RecallScope;
  state: "thinking" | "done" | "error" | "stopped";
  answer?: RecallAnswer;
  error?: string;
}

interface Session {
  turns: Turn[];
  ask(question: string, scope: RecallScope, limit?: number): Promise<void>;
  stop(id: string): void;
  clear(): void;
}

let counter = 0;

export const useRecall = create<Session>((set, get) => ({
  turns: [],
  async ask(question, scope, limit = 8) {
    const q = question.trim();
    if (!q) return;
    const id = `q${Date.now().toString(36)}${counter++}`;
    const patch = (t: Partial<Turn>) => set((s) => ({ turns: s.turns.map((x) => (x.id === id ? { ...x, ...t } : x)) }));
    set((s) => ({ turns: [...s.turns, { id, question: q, scope, state: "thinking" }] }));
    try {
      const answer = await RecallService.Ask({ id, question: q, scope, limit });
      patch({ state: "done", answer });
    } catch (e) {
      const err = toAppError(e);
      if (err.code === "cancelled") patch({ state: "stopped" });
      else patch({ state: "error", error: err.message });
    }
  },
  stop(id) {
    void RecallService.Cancel(id);
    set((s) => ({ turns: s.turns.map((x) => (x.id === id && x.state === "thinking" ? { ...x, state: "stopped" } : x)) }));
  },
  clear() {
    for (const t of get().turns) if (t.state === "thinking") void RecallService.Cancel(t.id);
    set({ turns: [] });
  },
}));
