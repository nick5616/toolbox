/**
 * The Conduit (SPEC §8.2): a strip of stage nodes joined by a line of light, with their counts. Light flows along
 * the line toward stages with running items (CSS transform only). A click filters the queue. Below `COLLAPSE_BELOW`
 * px it shows the five families instead of the thirteen stages.
 */
import { useMemo, useState } from "react";
import { FoundryStage } from "@/lib/api";
import { useElementSize } from "@/lib/useElementSize";
import { STAGE_FAMILY, STAGE_LABEL, isRunning, useFoundry, type StageFamily } from "@/foundry/state";
import { CONDUIT_STAGES, FAMILIES, familyCounts, familyTone, stageCounts, stageTone, type StageTone } from "@/foundry/selectors";
import { useFoundryView } from "@/foundry/viewState";
import { StageGlyph } from "./glyphs";
import styles from "./conduit.module.css";

/** The Conduit's own width at a 960 px window is about 740 px (SPEC §8.2: it collapses there). */
export const COLLAPSE_BELOW = 800;

const FAMILY_STAGE: Record<StageFamily, FoundryStage> = {
  spec: FoundryStage.StageSpeccing,
  build: FoundryStage.StageBuilding,
  verify: FoundryStage.StageVerifying,
  you: FoundryStage.StageYourCheck,
  done: FoundryStage.StageDone,
};

const RUNNING_FAMILIES: ReadonlySet<StageFamily> = new Set<StageFamily>(["spec", "build", "verify"]);

interface Node {
  id: string;
  label: string;
  stage: FoundryStage;
  tone: StageTone;
  count: number;
  running: boolean;
  active: boolean;
  onClick: () => void;
}

export function Conduit() {
  const items = useFoundry((s) => s.items);
  const projectFilter = useFoundry((s) => s.projectFilter);
  const stageFilter = useFoundry((s) => s.stageFilter);
  const setStageFilter = useFoundry((s) => s.setStageFilter);
  const familyFilter = useFoundryView((s) => s.familyFilter);
  const setFamilyFilter = useFoundryView((s) => s.setFamilyFilter);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const { width } = useElementSize(el);
  const collapsed = width > 0 && width < COLLAPSE_BELOW;

  const scoped = useMemo(() => Object.values(items).filter((it) => !projectFilter || it.projectId === projectFilter), [items, projectFilter]);
  const nodes = useMemo<Node[]>(() => {
    if (collapsed) {
      const counts = familyCounts(scoped);
      const running = new Set<StageFamily>();
      for (const it of scoped) if (isRunning(it.stage)) running.add(STAGE_FAMILY[it.stage]);
      return FAMILIES.map((f) => ({
        id: f.id,
        label: f.label,
        stage: FAMILY_STAGE[f.id],
        tone: familyTone(f.id),
        count: counts[f.id],
        running: RUNNING_FAMILIES.has(f.id) && running.has(f.id),
        active: familyFilter === f.id,
        onClick: () => {
          setStageFilter("");
          setFamilyFilter(familyFilter === f.id ? "" : f.id);
        },
      }));
    }
    const counts = stageCounts(scoped);
    return CONDUIT_STAGES.map((s) => ({
      id: s,
      label: STAGE_LABEL[s],
      stage: s,
      tone: stageTone(s),
      count: counts[s] ?? 0,
      running: isRunning(s) && (counts[s] ?? 0) > 0,
      active: stageFilter === s,
      onClick: () => {
        setFamilyFilter("");
        setStageFilter(stageFilter === s ? "" : s);
      },
    }));
  }, [collapsed, scoped, stageFilter, familyFilter, setStageFilter, setFamilyFilter]);

  return (
    <nav ref={setEl} className={styles.conduit} aria-label="Stages" data-collapsed={collapsed} data-testid="conduit">
      <ol className={styles.row}>
        {nodes.map((n, i) => (
          <li key={n.id} className={styles.cell}>
            {i > 0 && <span className={styles.seg} data-flow={n.running} aria-hidden="true" />}
            <button
              type="button"
              className={styles.node}
              data-tone={n.tone}
              data-active={n.active}
              data-lit={n.count > 0}
              data-running={n.running}
              aria-pressed={n.active}
              aria-label={`${n.label}: ${n.count}`}
              data-tip={`${n.label}: ${n.count} ${n.count === 1 ? "item" : "items"}${n.active ? " (click to show all)" : " (click to filter)"}`}
              onClick={n.onClick}
            >
              <StageGlyph stage={n.stage} size={collapsed ? 22 : 24} decorative />
              <span className={styles.count} aria-hidden="true">
                {n.count}
              </span>
              {collapsed && (
                <span className={styles.label} aria-hidden="true">
                  {n.label}
                </span>
              )}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
