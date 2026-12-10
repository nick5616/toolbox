/**
 * Foundry's states (SPEC §8.3): first run ("Point me at your repos"), missing tools (the app's one DepsGate banner
 * for Claude Code and Git), and the sunstone banners: factory paused, budget reached, plan resting, engine problem.
 */
import { useEffect } from "react";
import { Button } from "@/components";
import { FoundryService } from "@/lib/api";
import { DepsGate, setRequiresOverride, useDepsGate } from "@/tools/_kit/DepsGate";
import { useDeps } from "@/state/deps";
import { useFoundry } from "@/foundry/state";
import { act, clock } from "./act";
import { ObeliskMark } from "./glyphs";
import { Tablet } from "./kit";
import { useNow } from "./useNow";
import styles from "./states.module.css";

export const FOUNDRY_MODULE = "foundry";
/** Dependency IDs Foundry needs (core/deps: ClaudeCode, Git). */
export const FOUNDRY_DEPS = ["claude-code", "git"] as const;

/** Tells the app's DepsGate that Foundry needs Claude Code and Git, for as long as the tool is mounted. */
export function useFoundryRequires(): void {
  useEffect(() => {
    setRequiresOverride(FOUNDRY_MODULE, [...FOUNDRY_DEPS]);
    return () => setRequiresOverride(FOUNDRY_MODULE, null);
  }, []);
}

/** Claude Code / Git missing: the shared banner, plus a way to check again after installing. */
export function DepsStrip() {
  const gate = useDepsGate(FOUNDRY_MODULE);
  const checking = useDeps((s) => s.checking);
  return (
    <div className={styles.deps} data-blocked={gate.blocked}>
      <DepsGate moduleId={FOUNDRY_MODULE} />
      {gate.blocked && (
        <Button size="sm" variant="secondary" icon="refresh-cw" loading={checking} data-tip="Look for Claude Code and Git again" onClick={() => void useDeps.getState().recheck()}>
          Check again
        </Button>
      )}
    </div>
  );
}

/** The empty obelisk: nothing to show until a repos folder is chosen. */
export function FirstRun() {
  const choose = () => void act("Couldn't set the repos folder", () => FoundryService.ChooseReposFolder());
  return (
    <div className={styles.first} data-testid="first-run">
      <span className={styles.bigMark}>
        <ObeliskMark size={72} decorative />
      </span>
      <h2 className={styles.firstTitle}>Point me at your repos</h2>
      <p className={styles.firstLine}>Foundry reads every repo in one folder (no AI, no tokens) and lines up the work.</p>
      <Button variant="primary" icon="folder-open" onClick={choose}>
        Choose repos folder…
      </Button>
    </div>
  );
}

/** Factory paused, budget reached, plan resting and engine problems: sunstone (or ember) tablets with their way out. */
export function Banners() {
  const status = useFoundry((s) => s.status);
  const hasKey = useFoundry((s) => (s.settings?.apiKeySource ?? "") !== "");
  const setScreen = useFoundry((s) => s.setScreen);
  const loaded = useFoundry((s) => s.loaded);
  const now = useNow();
  const resting = status.planRestsUntil > now;
  const out = [];
  if (status.problem) {
    out.push(
      <Tablet key="problem" tone="ember" title="Foundry can't run right now">
        {status.problem}
      </Tablet>,
    );
  }
  if (status.budgetHit) {
    out.push(
      <Tablet
        key="budget"
        tone="sunstone"
        title="Budget reached"
        actions={
          <Button size="sm" variant="primary" data-tip="Open Settings to raise the budget" onClick={() => setScreen("settings")}>
            Raise
          </Button>
        }
      >
        {status.budgetHit === "item" ? "An item reached its budget." : status.budgetHit === "day" ? "Today's API budget is used." : status.budgetHit} Nothing new starts until you raise it.
      </Tablet>,
    );
  }
  if (status.paused) {
    out.push(
      <Tablet
        key="paused"
        tone="sunstone"
        title="The factory is paused"
        actions={
          <Button size="sm" variant="primary" icon="play" onClick={() => void act("Couldn't resume the factory", () => FoundryService.PauseFactory(false))}>
            Resume
          </Button>
        }
      >
        Running steps finish; nothing new starts.
      </Tablet>,
    );
  }
  if (resting && !hasKey) {
    out.push(
      <Tablet
        key="rest"
        tone="sunstone"
        title={`Your plan is resting until ${clock(status.planRestsUntil)}`}
        actions={
          <Button size="sm" variant="secondary" onClick={() => setScreen("settings")}>
            Add an API key
          </Button>
        }
      >
        Add an API key to keep going.
      </Tablet>,
    );
  }
  if (loaded && !status.ready && !status.problem) {
    out.push(
      <Tablet key="start" tone="plain">
        Foundry is starting…
      </Tablet>,
    );
  }
  if (out.length === 0) return null;
  return (
    <div className={styles.banners} role="region" aria-label="Factory status">
      {out}
    </div>
  );
}
