/**
 * The Chamber (SPEC §8.2): the selected item. Its header names the item and offers what you can do at its stage;
 * below are the five tabs the other packages build (Spec, Terminal, Checks, Changes, Runs). At 1100 px and below
 * it overlays the queue from the right and Esc closes it.
 */
import { useState, type KeyboardEvent } from "react";
import { Button, IconButton, MenuButton, Switch, type MenuItem } from "@/components";
import { FoundryService, FoundryStage, type FoundryItem } from "@/lib/api";
import { useElementSize } from "@/lib/useElementSize";
import { CHAMBER_TABS, STAGE_LABEL, isTerminal, useFoundry, type ChamberTab } from "@/foundry/state";
import { list, stageTone } from "@/foundry/selectors";
import { useFoundryView } from "@/foundry/viewState";
import { act } from "./act";
import { ChangesTab } from "./ChangesTab";
import { ChecksTab } from "./ChecksTab";
import { GateGlyph, StageGlyph } from "./glyphs";
import { canPause, hasDeploy, pauseOrResume, SETTLING, takeTheWheel } from "./itemActions";
import { Chip, Empty, Tablet, usd } from "./kit";
import { KEYS, TAB_KEYS } from "./keys";
import { RunsTab } from "./RunsTab";
import { SpecTab } from "./SpecTab";
import { TerminalTab } from "./TerminalTab";
import styles from "./chamber.module.css";

export const TAB_LABEL: Record<ChamberTab, string> = { spec: "Spec", terminal: "Terminal", checks: "Checks", changes: "Changes", runs: "Runs" };
const TAB_KEY: Record<ChamberTab, string> = Object.fromEntries(Object.entries(TAB_KEYS).map(([k, v]) => [v, k])) as Record<ChamberTab, string>;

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

interface ItemAction {
  id: string;
  label: string;
  icon: string;
  tip: string;
  kbd?: string;
  primary?: boolean;
  danger?: boolean;
  onClick: () => void;
}

/** The actions an item offers at its stage, most important first (Abandon last, it overflows first). */
export function actionsFor(item: FoundryItem, hasDeployCmd: boolean, settling: boolean): ItemAction[] {
  const out: ItemAction[] = [];
  const view = useFoundryView.getState();
  if (item.stage === FoundryStage.StageStuck) {
    out.push({ id: "retry", label: "Retry", icon: "rotate-cw", tip: "Run the stage that failed again", primary: true, onClick: () => void act("Couldn't retry", () => FoundryService.Retry(item.id)) });
  }
  if (item.stage === FoundryStage.StageReady) {
    if (hasDeployCmd) out.push({ id: "deploy", label: "Deploy", icon: "rocket", tip: "Run the project's deploy command", kbd: KEYS.approve, primary: true, onClick: () => view.setDeployAsk(item.id) });
    out.push({ id: "done", label: "Mark done", icon: "check", tip: hasDeployCmd ? "Finish without deploying" : "This project has no deploy command: finish the item", primary: !hasDeployCmd, kbd: hasDeployCmd ? undefined : KEYS.approve, onClick: () => void act("Couldn't mark the item done", () => FoundryService.MarkDone(item.id)) });
  }
  if ((item.stage === FoundryStage.StageReady || item.stage === FoundryStage.StageDeploying) && settling) {
    out.push({ id: "anyway", label: "Deploy anyway", icon: "triangle-alert", tip: "Deploy now, even though other items still have uncommitted files here", onClick: () => view.setAnywayAsk(item.id) });
  }
  if (item.stage === FoundryStage.StagePaused) out.push({ id: "resume", label: "Resume", icon: "play", tip: "Carry on from where it paused", kbd: KEYS.pause, primary: true, onClick: () => void pauseOrResume(item) });
  else if (canPause(item.stage)) out.push({ id: "pause", label: "Pause", icon: "pause", tip: "Stop this item; a running run is cancelled and resumes later", kbd: KEYS.pause, onClick: () => void pauseOrResume(item) });
  if (!isTerminal(item.stage) && item.stage !== FoundryStage.StageQueued) {
    out.push({ id: "wheel", label: "Take the wheel", icon: "square-terminal", tip: "Open the terminal tab and work on this item yourself", kbd: KEYS.wheel, onClick: () => takeTheWheel(item) });
  }
  if (!isTerminal(item.stage)) out.push({ id: "abandon", label: "Abandon", icon: "trash-2", tip: "Stop this item for good", danger: true, onClick: () => view.setAbandonId(item.id) });
  return out;
}

/** How many actions fit in `width` px (more than that go into More…). Unknown width: all. */
export function actionCapacity(width: number): number {
  return width > 0 ? Math.max(2, Math.floor((width - 16) / 116)) : 99;
}

function ActionBar({ actions, width }: { actions: ItemAction[]; width: number }) {
  const cap = actionCapacity(width);
  const inline = actions.length <= cap ? actions : actions.slice(0, cap - 1);
  const rest = actions.length <= cap ? [] : actions.slice(cap - 1);
  const items: MenuItem[] = rest.map((a) => ({ id: a.id, label: a.label, icon: a.icon, tip: a.tip, onSelect: a.onClick }));
  return (
    <div className={styles.actions} role="group" aria-label="Item actions">
      {inline.map((a) => (
        <Button key={a.id} size="sm" variant={a.primary ? "primary" : a.danger ? "danger" : "secondary"} icon={a.icon} kbd={a.kbd} data-tip={a.tip} onClick={a.onClick}>
          {a.label}
        </Button>
      ))}
      {items.length > 0 && <MenuButton label="More…" icon="ellipsis" size="sm" variant="ghost" items={() => items} />}
    </div>
  );
}

export function Chamber({ overlay }: { overlay: boolean }) {
  const selected = useFoundry((s) => s.selected);
  const item = useFoundry((s) => s.items[s.selected]);
  const project = useFoundry((s) => (s.items[s.selected] ? s.projects[s.items[s.selected]!.projectId] : undefined));
  const tab = useFoundry((s) => s.tab);
  const setTab = useFoundry((s) => s.setTab);
  const setChamberOpen = useFoundryView((s) => s.setChamberOpen);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const { width } = useElementSize(el);

  if (!item) {
    if (overlay) return null;
    return (
      <aside className={styles.chamber} aria-label="Chamber">
        <Empty title={selected ? "That item is gone" : "Select an item to open it here"} />
      </aside>
    );
  }
  const tone = stageTone(item.stage);
  const gate = item.stage === FoundryStage.StageSpecReview || item.stage === FoundryStage.StageYourCheck || item.stage === FoundryStage.StageReady;
  const settling = SETTLING.test(item.waiting);
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = CHAMBER_TABS.indexOf(tab);
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? CHAMBER_TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    const t = CHAMBER_TABS[(next + CHAMBER_TABS.length) % CHAMBER_TABS.length];
    if (t) {
      setTab(t);
      requestAnimationFrame(() => document.getElementById(`fd-tab-${t}`)?.focus());
    }
  };
  const count = (t: ChamberTab): number => (t === "checks" ? list(item.checks).length : t === "changes" ? list(item.commits).length : 0);

  return (
    <aside ref={setEl} className={styles.chamber} data-overlay={overlay} data-tone={tone} aria-label={`${item.id} ${item.title}`}>
      <header className={styles.head}>
        <span className={styles.glyph} data-tone={tone}>
          {gate ? <GateGlyph size={24} decorative /> : <StageGlyph stage={item.stage} size={24} decorative />}
        </span>
        <span className={styles.titles}>
          <span className={styles.title} data-tip={item.title}>
            {item.title || item.request.split("\n")[0]}
          </span>
          <span className={styles.meta}>
            <span className={styles.id}>{item.id}</span>
            <Chip tone={tone} title={`Stage: ${STAGE_LABEL[item.stage]}`}>
              {STAGE_LABEL[item.stage]}
            </Chip>
            <span>{project?.name ?? item.projectId}</span>
            {item.branch && <span className={styles.mono}>{item.branch}</span>}
            {item.cost.usd > 0 && <span className={styles.mono}>{usd(item.cost.usd)}</span>}
            {item.round > 0 && <span className={styles.mono}>round {item.round}</span>}
          </span>
        </span>
        {item.stage === FoundryStage.StageQueued && (
          <Switch checked={item.quick} onChange={(v) => void act("Couldn't change Quick", () => FoundryService.SetQuick(item.id, v))} label="Quick" tip="Sonnet writes a short spec instead of Opus (before speccing starts)" />
        )}
        {overlay && <IconButton size="sm" icon="x" label="Close" kbd={KEYS.close} onClick={() => setChamberOpen(false)} />}
      </header>
      {item.stage === FoundryStage.StageStuck && item.problem && (
        <Tablet tone="ember" title={item.problem.message} className={styles.tablet}>
          {item.problem.hint}
        </Tablet>
      )}
      {item.stage !== FoundryStage.StageStuck && item.waiting && (
        <Tablet tone="sunstone" className={styles.tablet}>
          {item.waiting}
        </Tablet>
      )}
      <ActionBar actions={actionsFor(item, hasDeploy(project), settling)} width={width} />
      <div className={styles.tabs} role="tablist" aria-label="Item views" onKeyDown={onTabKey}>
        {CHAMBER_TABS.map((t) => (
          <button
            key={t}
            id={`fd-tab-${t}`}
            type="button"
            role="tab"
            aria-selected={t === tab}
            aria-controls="fd-tabpanel"
            tabIndex={t === tab ? 0 : -1}
            className={styles.tab}
            data-active={t === tab}
            data-tip={`${TAB_LABEL[t]} (${TAB_KEY[t]})`}
            onClick={() => setTab(t)}
          >
            {TAB_LABEL[t]}
            {count(t) > 0 && <span className={styles.count}>{count(t)}</span>}
          </button>
        ))}
      </div>
      <div id="fd-tabpanel" role="tabpanel" aria-labelledby={`fd-tab-${tab}`} className={styles.panel}>
        <ChamberBody item={item} tab={tab} />
      </div>
    </aside>
  );
}
