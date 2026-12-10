import { useEffect, useRef, useState } from "react";
import { Browser } from "@wailsio/runtime";
import { Button } from "@/components/Button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { toast } from "@/components/toast";
import { FoundryService, type FoundryProposal, type FoundrySource } from "@/lib/api";
import { copyText } from "@/lib/copy";
import { toAppError } from "@/lib/errors";
import { on } from "@/lib/events";
import { Chip, Empty, Tablet } from "./kit";
import styles from "./playbook.module.css";

/** Only web pages open from here. */
export function isWebUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

const PREVIEW_LINES = 24;

function Change({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const lines = text.split("\n");
  const long = lines.length > PREVIEW_LINES;
  return (
    <div className={styles.change}>
      <pre className={styles.pre} tabIndex={0}>
        {all || !long ? text : lines.slice(0, PREVIEW_LINES).join("\n") + "\n…"}
      </pre>
      {long && (
        <button type="button" className={styles.linkBtn} onClick={() => setAll((a) => !a)}>
          {all ? "Show less" : `Show all ${lines.length} lines`}
        </button>
      )}
    </div>
  );
}

function Sources({ sources, onOpen }: { sources: readonly FoundrySource[]; onOpen: (s: FoundrySource) => void }) {
  if (sources.length === 0) return <p className={styles.dim}>No sources given.</p>;
  return (
    <ul className={styles.sources} aria-label="Sources">
      {sources.map((s, i) => (
        <li key={`${s.url}-${i}`}>
          {isWebUrl(s.url) ? (
            <button type="button" className={styles.linkBtn} title={s.url} onClick={() => onOpen(s)}>
              {s.title || hostOf(s.url)}
            </button>
          ) : (
            <span title={s.url}>{s.title || s.url}</span>
          )}
          <span className={styles.dim}>{hostOf(s.url)}</span>
        </li>
      ))}
    </ul>
  );
}

function Card({ p, onOpen, onDecide }: { p: FoundryProposal; onOpen: (s: FoundrySource) => void; onDecide: (p: FoundryProposal, status: "accepted" | "dismissed") => Promise<void> }) {
  const [busy, setBusy] = useState<"" | "accepted" | "dismissed">("");
  const decide = async (status: "accepted" | "dismissed") => {
    setBusy(status);
    await onDecide(p, status);
    setBusy("");
  };
  const sources = p.sources ?? [];
  return (
    <li className={styles.proposal} aria-label={`Proposal: ${p.title}`}>
      <h4 className={styles.proposalTitle}>{p.title}</h4>
      <div className={styles.lessonHead}>
        {p.needsApp ? <Chip tone="sunstone">needs a Toolbox update</Chip> : p.file ? <Chip tone="ichor">changes {p.file}</Chip> : <Chip>setting</Chip>}
      </div>
      {p.why && (
        <p className={styles.field}>
          <span className={styles.fieldLabel}>Why</span> {p.why}
        </p>
      )}
      {p.effect && (
        <p className={styles.field}>
          <span className={styles.fieldLabel}>Expected effect</span> {p.effect}
        </p>
      )}
      <Sources sources={sources} onOpen={onOpen} />
      {p.needsApp ? (
        <Tablet tone="sunstone" title="Needs a Toolbox update" actions={<Button size="sm" icon="copy" onClick={() => void copyText(p.change, { what: "the note" })}>Copy</Button>}>
          <p className={styles.noteBody}>{p.change}</p>
          <p className={styles.dim}>Foundry can't apply this by itself. Copy the note when you ask for the update.</p>
        </Tablet>
      ) : (
        p.change && <Change text={p.change} />
      )}
      <div className={styles.actions}>
        {!p.needsApp && (
          <Button size="sm" variant="primary" icon="check" loading={busy === "accepted"} disabled={busy !== ""} title="Applies the change as a new playbook version" onClick={() => void decide("accepted")}>
            Accept
          </Button>
        )}
        <Button size="sm" variant="ghost" icon="x" loading={busy === "dismissed"} disabled={busy !== ""} onClick={() => void decide("dismissed")}>
          Dismiss
        </Button>
      </div>
    </li>
  );
}

export interface ScoutPanelProps {
  proposals: readonly FoundryProposal[];
  /** Reloads proposals. */
  onProposals: () => Promise<void>;
  /** Reloads the playbook (an accepted proposal changed it). */
  onPlaybook: () => Promise<void>;
}

/** Scout, the "latest research" loop (SPEC §10.4): it proposes, you decide. */
export function ScoutPanel({ proposals, onProposals, onPlaybook }: ScoutPanelProps) {
  const [runId, setRunId] = useState("");
  const [starting, setStarting] = useState(false);
  const [outcome, setOutcome] = useState("");
  const [link, setLink] = useState<FoundrySource | null>(null);
  const reload = useRef(onProposals);
  reload.current = onProposals;

  // The run ends with a foundry:run event; a slow poll covers a missed one.
  useEffect(() => {
    if (!runId) return;
    const off = on("foundry:run", (r) => {
      if (r.id !== runId || r.status === "running") return;
      setRunId("");
      setOutcome(r.status === "ok" ? "Scout finished." : `Scout didn't finish: ${r.error || r.status}`);
      void reload.current();
    });
    const t = window.setInterval(() => void reload.current(), 15000);
    return () => {
      off();
      window.clearInterval(t);
    };
  }, [runId]);

  const start = async () => {
    setStarting(true);
    setOutcome("");
    try {
      setRunId(await FoundryService.StartScout());
    } catch (e) {
      toast({ title: "Couldn't start Scout", description: toAppError(e).message, tone: "danger" });
    } finally {
      setStarting(false);
    }
  };

  const decide = async (p: FoundryProposal, status: "accepted" | "dismissed") => {
    try {
      await FoundryService.DecideProposal(p.id, status);
      if (status === "accepted") {
        await onPlaybook();
        toast({ title: "Playbook updated", description: p.title, tone: "success" });
      }
      await onProposals();
    } catch (e) {
      toast({ title: status === "accepted" ? "Couldn't apply it" : "Couldn't dismiss it", description: toAppError(e).message, tone: "danger" });
    }
  };

  const open = proposals.filter((p) => p.status === "proposed");
  const decided = proposals.filter((p) => p.status !== "proposed");
  return (
    <div className={styles.scout}>
      <Tablet tone="ichor" title="Scout" actions={<Button size="sm" variant="primary" icon="search" loading={starting || runId !== ""} onClick={() => void start()}>{runId ? "Looking…" : "Run Scout"}</Button>}>
        <p className={styles.noteBody}>
          Scout searches the web (Opus, with web search) for new Claude Code features, new models and recent write-ups on agentic coding. It reads your playbook and the Ledger, then proposes changes. You approve every change; nothing is applied without you.
        </p>
        {runId && (
          <p className={styles.dim} role="status">
            Scout is looking. This can take several minutes; proposals appear below when it's done.
          </p>
        )}
        {outcome && (
          <p className={styles.dim} role="status">
            {outcome}
          </p>
        )}
      </Tablet>

      <section aria-label="Proposals">
        <h3 className={styles.h}>Proposals ({open.length})</h3>
        {open.length === 0 ? (
          <Empty title="No proposals waiting">
            <p className={styles.dim}>Run Scout to look for improvements.</p>
          </Empty>
        ) : (
          <ul className={styles.list}>
            {open.map((p) => (
              <Card key={p.id} p={p} onOpen={setLink} onDecide={decide} />
            ))}
          </ul>
        )}
      </section>

      {decided.length > 0 && (
        <details className={styles.earlier}>
          <summary>Earlier proposals ({decided.length})</summary>
          <ul className={styles.accepted}>
            {decided.map((p) => (
              <li key={p.id}>
                <span>{p.title}</span>
                <Chip tone={p.status === "accepted" ? "verdigris" : "pearl"}>{p.status}</Chip>
              </li>
            ))}
          </ul>
        </details>
      )}

      <ConfirmDialog
        open={link !== null}
        title="Open this link in your browser?"
        body={<span className={styles.url}>{link?.url}</span>}
        confirmLabel="Open"
        onCancel={() => setLink(null)}
        onConfirm={() => {
          if (link && isWebUrl(link.url)) void Browser.OpenURL(link.url).catch(() => undefined);
          setLink(null);
        }}
      />
    </div>
  );
}
