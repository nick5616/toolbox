/**
 * Ask for Overprint, ready to mount: hand it the sheet and the open print, and
 * what to do when a suggestion is taken.
 */
import { useMemo, useRef } from "react";
import type { Document, Print } from "@bindings/modules/overprint/models";
import { OverprintService } from "@/lib/api";
import { AskPanel } from "./AskPanel";
import type { AskAdapter } from "./types";

export interface OverprintAskProps {
  doc: Document;
  printId: string;
  /** Hang the print beside the others, open it, and mark the sheet as using Ask. */
  onTake(print: Print): void;
  onClose(): void;
}

export function OverprintAsk({ doc, printId, onTake, onClose }: OverprintAskProps) {
  const now = useRef({ doc, printId, onTake });
  now.current = { doc, printId, onTake };
  const adapter = useMemo<AskAdapter<Print>>(
    () => ({
      state: () => OverprintService.AskState(),
      enable: (on) => OverprintService.AskEnable(on),
      ideas: (wish) => {
        const call = OverprintService.AskIdeas(now.current.doc, now.current.printId, wish);
        return Object.assign(
          call.then((o) => ({ edits: o.edits ?? [], skipped: o.skipped ?? [], value: o.print })),
          { cancel: () => void call.cancel() },
        );
      },
      take: (p) => now.current.onTake(p),
    }),
    [],
  );
  return <AskPanel adapter={adapter} onClose={onClose} noun="print" />;
}
