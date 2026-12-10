/**
 * Foundry (Phase 26): a headless software factory for your repos. Wave 0
 * skeleton: F5 builds the Obelisk layout (Reliquary, Conduit, Queue, Chamber,
 * Inscribe, states, Studio mode) around the tab/screen components the other
 * packages own.
 */
import { useEffect } from "react";
import { Button, ToolHeader } from "@/components";
import type { ToolViewProps } from "@/lib/toolActions";
import { CHAMBER_TABS, STAGE_LABEL, sortQueue, subscribeFoundry, useFoundry, type ChamberTab } from "@/foundry/state";
import type { FoundryItem } from "@/lib/api";
import { ChangesTab } from "./ui/ChangesTab";
import { ChecksTab } from "./ui/ChecksTab";
import { LedgerScreen } from "./ui/LedgerScreen";
import { PlaybookScreen } from "./ui/PlaybookScreen";
import { RunsTab } from "./ui/RunsTab";
import { SpecTab } from "./ui/SpecTab";
import { TerminalTab } from "./ui/TerminalTab";
import "./ui/tokens.css";

const TAB_LABEL: Record<ChamberTab, string> = { spec: "Spec", terminal: "Terminal", checks: "Checks", changes: "Changes", runs: "Runs" };

export function ChamberBody({ item, tab }: { item: FoundryItem; tab: ChamberTab }) {
  switch (tab) {
    case "spec":
      return <SpecTab item={item} />;
    case "terminal":
      return <TerminalTab item={item} />;
    case "checks":
      return <ChecksTab item={item} />;
    case "changes":
      return <ChangesTab item={item} />;
    case "runs":
      return <RunsTab item={item} />;
  }
}

export default function FoundryView(_props: ToolViewProps) {
  const screen = useFoundry((s) => s.screen);
  const items = useFoundry((s) => s.items);
  const selected = useFoundry((s) => s.selected);
  const tab = useFoundry((s) => s.tab);
  useEffect(() => {
    const release = subscribeFoundry();
    void useFoundry.getState().load();
    return release;
  }, []);
  const item = selected ? items[selected] : undefined;
  return (
    <div data-design="foundry" style={{ height: "100%", display: "flex", flexDirection: "column", background: "var(--fd-void)", color: "var(--fd-text)" }}>
      <ToolHeader aria-label="Foundry">
        <Button onClick={() => useFoundry.getState().setScreen("forge")}>Forge</Button>
        <Button onClick={() => useFoundry.getState().setScreen("ledger")}>Ledger</Button>
        <Button onClick={() => useFoundry.getState().setScreen("playbook")}>Playbook</Button>
      </ToolHeader>
      {screen === "ledger" ? (
        <LedgerScreen />
      ) : screen === "playbook" ? (
        <PlaybookScreen />
      ) : (
        <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
          <ul style={{ width: 320, overflow: "auto", margin: 0, padding: 0, listStyle: "none" }}>
            {sortQueue(Object.values(items)).map((it) => (
              <li key={it.id}>
                <button type="button" onClick={() => useFoundry.getState().select(it.id)}>
                  {it.id} {it.title} · {STAGE_LABEL[it.stage]}
                </button>
              </li>
            ))}
          </ul>
          {item && (
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
              <div role="tablist">
                {CHAMBER_TABS.map((t) => (
                  <button key={t} role="tab" aria-selected={t === tab} type="button" onClick={() => useFoundry.getState().setTab(t)}>
                    {TAB_LABEL[t]}
                  </button>
                ))}
              </div>
              <ChamberBody item={item} tab={tab} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
