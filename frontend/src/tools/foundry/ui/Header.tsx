/**
 * Foundry's header row (SPEC §8.2), portaled into the shell's top bar by `<ToolHeader>` (inline in Studio mode and
 * when embedded): the mark, Needs you, the billing source and today's spend, the agents meter, and the actions.
 * It never wraps: it measures itself and moves the least important actions into More…
 */
import { useState } from "react";
import { Button, IconButton, MenuButton, type MenuItem } from "@/components";
import { useElementSize } from "@/lib/useElementSize";
import { FoundryService, type FoundryStatus } from "@/lib/api";
import { useFoundry, type FoundryScreen } from "@/foundry/state";
import { useFoundryView } from "@/foundry/viewState";
import { act, clock } from "./act";
import { ObeliskMark } from "./glyphs";
import { Chip, usd } from "./kit";
import { KEYS } from "./keys";
import { useNow } from "./useNow";
import styles from "./header.module.css";

/** Below this header width the secondary actions move into More…; below TINY the meter and Settings do too. */
export const HEADER_TIGHT = 980;
export const HEADER_TINY = 700;

export interface BillingView {
  /** Chips left to right: tone and text. */
  chips: Array<{ id: string; tone: "pearl" | "sunstone"; text: string; title: string }>;
}

/** What the billing chips say (SPEC §5.10): "Max plan", "API · $3.20 today", "Plan resting until 15:00". */
export function billingView(status: FoundryStatus, now: number): BillingView {
  const resting = status.planRestsUntil > now;
  const chips: BillingView["chips"] = [];
  const onPlan = `${usd(Math.max(0, status.todayUsd - status.todayApiUsd))} on plan today`;
  if (resting) {
    chips.push({ id: "rest", tone: "sunstone", text: `Plan resting until ${clock(status.planRestsUntil)}`, title: "Your Max plan's usage limit was reached. New runs use your API key until then." });
  }
  if (status.billing === "api") {
    chips.push({ id: "api", tone: "sunstone", text: `API · ${usd(status.todayApiUsd)} today`, title: `Runs are billed to your API key. ${onPlan}.` });
  } else if (!resting) {
    chips.push({ id: "plan", tone: "pearl", text: "Max plan", title: `Runs use your Claude Max plan. ${usd(status.todayUsd)} notional today.` });
  }
  return { chips };
}

/** `▮▮▮▯ 3/4` as pips. */
export function AgentsMeter({ running, max }: { running: number; max: number }) {
  const n = Math.max(1, Math.min(8, max));
  return (
    <span className={styles.agents} role="img" aria-label={`${running} of ${max} agents running`} data-tip={`${running} of ${max} agents running`}>
      <span className={styles.pips} aria-hidden="true">
        {Array.from({ length: n }, (_, i) => (
          <span key={i} className={styles.pip} data-on={i < running} />
        ))}
      </span>
      <span className={styles.agentsText} aria-hidden="true">
        {running}/{max}
      </span>
    </span>
  );
}

export function Header({ studio, showStudio, onToggleStudio, onNeeds }: { studio: boolean; showStudio: boolean; onToggleStudio: () => void; onNeeds: () => void }) {
  const status = useFoundry((s) => s.status);
  const screen = useFoundry((s) => s.screen);
  const setScreen = useFoundry((s) => s.setScreen);
  const openInscribe = useFoundryView((s) => s.openInscribe);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const { width } = useElementSize(el);
  const now = useNow();
  const tight = width > 0 && width < HEADER_TIGHT;
  const tiny = width > 0 && width < HEADER_TINY;
  const billing = billingView(status, now);
  const go = (s: FoundryScreen) => setScreen(screen === s ? "forge" : s);
  const togglePause = () => void act(status.paused ? "Couldn't resume the factory" : "Couldn't pause the factory", () => FoundryService.PauseFactory(!status.paused));

  const more: MenuItem[] = [];
  if (tight) {
    more.push({ id: "ledger", label: "Ledger", icon: "chart-column", onSelect: () => go("ledger") });
    more.push({ id: "playbook", label: "Playbook", icon: "book-open", onSelect: () => go("playbook") });
    if (showStudio) more.push({ id: "studio", label: studio ? "Leave Studio mode" : "Studio mode", icon: "maximize", onSelect: onToggleStudio });
    more.push({ id: "pause", label: status.paused ? "Resume factory" : "Pause factory", icon: status.paused ? "play" : "pause", onSelect: togglePause });
  }
  if (tiny) more.push({ id: "settings", label: "Settings", icon: "settings", onSelect: () => go("settings") });

  return (
    // The header is portaled into the shell's top bar, outside the tool's root: it carries the tokens itself.
    <div ref={setEl} className={styles.header} data-design="foundry" data-testid="foundry-header">
      {screen !== "forge" && <IconButton size="sm" icon="arrow-left" label="Back to the forge" onClick={() => setScreen("forge")} />}
      <span className={styles.mark}>
        <ObeliskMark decorative />
        {studio && !tiny && <span className={styles.name}>Foundry</span>}
      </span>
      <button
        type="button"
        className={styles.needs}
        data-on={status.needsYou > 0}
        data-tip={status.needsYou > 0 ? "Show what is waiting for you" : "Nothing is waiting for you"}
        onClick={onNeeds}
      >
        Needs you ({status.needsYou})
      </button>
      <span className={styles.billing}>
        {billing.chips.map((c) => (
          <Chip key={c.id} tone={c.tone} title={c.title}>
            {c.text}
          </Chip>
        ))}
      </span>
      {!tiny && <AgentsMeter running={status.running} max={status.maxAgents} />}
      <span className={styles.spacer} />
      <Button size="sm" variant="primary" icon="plus" kbd={KEYS.inscribe} data-tip="Write a feature request" onClick={() => openInscribe()}>
        Inscribe
      </Button>
      {!tight && (
        <>
          <Button size="sm" icon="chart-column" aria-pressed={screen === "ledger"} data-tip="What the factory spent, saved and learned" onClick={() => go("ledger")}>
            Ledger
          </Button>
          <Button size="sm" icon="book-open" aria-pressed={screen === "playbook"} data-tip="The prompts and principles every stage runs on" onClick={() => go("playbook")}>
            Playbook
          </Button>
        </>
      )}
      {!tiny && <IconButton size="sm" icon="settings" label="Settings" pressed={screen === "settings"} data-tip="Repos folder, budgets, models and billing" onClick={() => go("settings")} />}
      {!tight && showStudio && (
        <IconButton size="sm" icon="maximize" label={studio ? "Leave Studio mode" : "Studio mode"} pressed={studio} data-tip="Take the whole window, hiding the sidebar and top bar" onClick={onToggleStudio} />
      )}
      {!tight && (
        <Button size="sm" icon={status.paused ? "play" : "pause"} data-tip={status.paused ? "Let the factory start new runs again" : "Stop starting new runs (running ones finish their step)"} kbd={KEYS.pauseFactory} onClick={togglePause}>
          {status.paused ? "Resume factory" : "Pause factory"}
        </Button>
      )}
      {more.length > 0 && <MenuButton label="More…" icon="ellipsis" size="sm" variant="ghost" items={() => more} />}
    </div>
  );
}
