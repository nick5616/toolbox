import { useState } from "react";
import { SegmentedControl } from "@/components/SegmentedControl";
import { useFoundry } from "@/foundry/state";
import { LessonsPanel } from "./LessonsPanel";
import { PlaybookFiles } from "./PlaybookFiles";
import { ScoutPanel } from "./ScoutPanel";
import { Chip, Empty } from "./kit";
import { usePlaybookData } from "./playbookData";
import styles from "./playbook.module.css";

type Section = "playbook" | "lessons" | "scout";

/** The playbook, the lessons and Scout (SPEC §10.1, §10.2, §10.4). */
export function PlaybookScreen() {
  const [section, setSection] = useState<Section>("playbook");
  const data = usePlaybookData();
  const statusLessons = useFoundry((s) => s.status.proposedLessons);
  const proposedLessons = data.lessons.filter((l) => l.status === "proposed").length;
  const waiting = data.loaded ? proposedLessons : statusLessons;
  const openProposals = data.proposals.filter((p) => p.status === "proposed").length;

  return (
    <div className={styles.root}>
      <div className={styles.bar}>
        <SegmentedControl
          size="sm"
          aria-label="Playbook section"
          value={section}
          onChange={setSection}
          options={[
            { value: "playbook", label: "Playbook", tip: "The instructions every agent run gets" },
            { value: "lessons", label: waiting > 0 ? `Lessons (${waiting})` : "Lessons", tip: "What the agents learned; you decide what to keep" },
            { value: "scout", label: openProposals > 0 ? `Scout (${openProposals})` : "Scout", tip: "Researches improvements; you decide what to apply" },
          ]}
        />
        {waiting > 0 && section !== "lessons" && (
          <Chip tone="sunstone" title="Lessons waiting for you">
            {waiting} to review
          </Chip>
        )}
      </div>
      <div className={styles.scroll}>
        {data.error ? (
          <Empty title="Couldn't read the playbook">
            <p className={styles.dim}>{data.error}</p>
          </Empty>
        ) : !data.loaded ? (
          <p className={styles.dim} role="status">
            Loading…
          </p>
        ) : section === "playbook" ? (
          <PlaybookFiles files={data.files} version={data.version} versions={data.versions} onChanged={data.reloadPlaybook} />
        ) : section === "lessons" ? (
          <LessonsPanel lessons={data.lessons} onChanged={data.reloadLessons} />
        ) : (
          <ScoutPanel proposals={data.proposals} onProposals={data.reloadProposals} onPlaybook={data.reloadPlaybook} />
        )}
      </div>
    </div>
  );
}
