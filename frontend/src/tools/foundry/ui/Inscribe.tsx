/**
 * Inscribe (SPEC §8.2): a feature request goes into the queue. The same fields serve the dialog (Mod+N) and the
 * always-visible dock at the bottom of the queue. Only armed projects can take items; with none armed the dock says
 * "Arm a project to start" and arms one inline. Pasting a markdown list or several paragraphs offers "Add N items".
 */
import { useMemo, useState, type KeyboardEvent } from "react";
import { Button, MenuButton, Modal, Select, Switch, TextArea, toast } from "@/components";
import { FoundryService, type FoundryProject } from "@/lib/api";
import { useFoundry } from "@/foundry/state";
import { useFoundryView } from "@/foundry/viewState";
import { act } from "./act";
import { splitRequests } from "./inscribeSplit";
import { Tablet } from "./kit";
import styles from "./inscribe.module.css";

/** Projects that can take items: armed git repos that exist. */
export function armedProjects(order: readonly string[], projects: Record<string, FoundryProject>): FoundryProject[] {
  return order.map((id) => projects[id]).filter((p): p is FoundryProject => !!p && p.armed && p.scan.isGit && !p.missing && !p.hidden);
}

/** Projects that could be armed: git repos that exist and aren't. */
export function armableProjects(order: readonly string[], projects: Record<string, FoundryProject>): FoundryProject[] {
  return order.map((id) => projects[id]).filter((p): p is FoundryProject => !!p && !p.armed && p.scan.isGit && !p.missing && !p.hidden);
}

export interface InscribeDraft {
  text: string;
  setText: (t: string) => void;
  quick: boolean;
  setQuick: (v: boolean) => void;
  projectId: string;
  setProjectId: (id: string) => void;
  armed: FoundryProject[];
  armable: FoundryProject[];
  /** What would be added: the preset (dropped files) or the text. */
  single: string[];
  /** The pasted text split into items (empty when it is one block). */
  many: string[];
  busy: boolean;
  /** Adds `items` (the text as one item, or the split). Resolves true when added. */
  add: (items: string[]) => Promise<boolean>;
}

export function useInscribeDraft(initialText: string, preset: readonly string[]): InscribeDraft {
  const order = useFoundry((s) => s.projectOrder);
  const projects = useFoundry((s) => s.projects);
  const last = useFoundryView((s) => s.lastProject);
  const setLast = useFoundryView((s) => s.setLastProject);
  const [text, setText] = useState(initialText);
  const [quick, setQuick] = useState(false);
  const [chosen, setProjectId] = useState("");
  const [busy, setBusy] = useState(false);
  const armed = useMemo(() => armedProjects(order, projects), [order, projects]);
  const armable = useMemo(() => armableProjects(order, projects), [order, projects]);
  const projectId = armed.some((p) => p.id === chosen) ? chosen : (armed.find((p) => p.id === last)?.id ?? armed[0]?.id ?? "");
  const many = useMemo(() => {
    if (preset.length > 1) return [...preset];
    const parts = splitRequests(text);
    return parts.length > 1 ? parts : [];
  }, [text, preset]);
  const single = preset.length > 0 ? [...preset] : text.trim() ? [text.trim()] : [];

  const add = async (items: string[]) => {
    const list = items.map((i) => i.trim()).filter(Boolean);
    if (!projectId || list.length === 0 || busy) return false;
    setBusy(true);
    const out = await act("Couldn't add to the queue", () => FoundryService.AddItems(list.map((request) => ({ projectId, request, quick }))));
    setBusy(false);
    if (!out) return false;
    setLast(projectId);
    setText("");
    toast({ tone: "success", title: out.length === 1 ? `Added ${out[0]?.id ?? "the item"}` : `Added ${out.length} items`, duration: 3000 });
    return true;
  };
  return { text, setText, quick, setQuick, projectId, setProjectId, armed, armable, single, many, busy, add };
}

/** "Arm a project to start": arms one inline (opens its arm sheet). */
export function ArmInline({ armable }: { armable: FoundryProject[] }) {
  const setArmId = useFoundryView((s) => s.setArmId);
  if (armable.length === 0) return <span className={styles.none}>No project here is a git repo yet. Initialise git in one from the Reliquary.</span>;
  if (armable.length === 1) {
    const p = armable[0]!;
    return (
      <Button size="sm" variant="primary" icon="shield-check" data-tip="Choose what Foundry may do in this repo, then arm it" onClick={() => setArmId(p.id)}>
        Arm {p.name}…
      </Button>
    );
  }
  return <MenuButton label="Arm a project…" icon="shield-check" size="sm" items={() => armable.map((p) => ({ id: p.id, label: p.name, icon: "shield-check", onSelect: () => setArmId(p.id) }))} />;
}

function ProjectPick({ d }: { d: InscribeDraft }) {
  return (
    <Select
      size="sm"
      aria-label="Project"
      value={d.projectId}
      onChange={d.setProjectId}
      options={d.armed.map((p) => ({ value: p.id, label: p.name }))}
    />
  );
}

/** The always-visible field at the bottom of the queue. */
export function InscribeDock() {
  const d = useInscribeDraft("", []);
  const [focused, setFocused] = useState(false);
  const ready = d.armed.length > 0;
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void d.add(d.single);
    }
  };
  if (!ready) {
    return (
      <div className={styles.dock} data-testid="inscribe-dock">
        <span className={styles.none}>Arm a project to start.</span>
        <ArmInline armable={d.armable} />
      </div>
    );
  }
  return (
    <div className={styles.dock} data-testid="inscribe-dock" data-focused={focused}>
      <TextArea
        aria-label="New feature request"
        placeholder="Inscribe a feature… (Ctrl+Enter adds it)"
        minRows={1}
        maxRows={focused || d.text ? 5 : 1}
        value={d.text}
        onChange={(e) => d.setText(e.target.value)}
        onKeyDown={onKey}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className={styles.field}
      />
      <div className={styles.dockRow}>
        <ProjectPick d={d} />
        <Switch checked={d.quick} onChange={d.setQuick} label="Quick" tip="Sonnet writes a short spec instead of Opus" />
        <span className={styles.grow} />
        {d.many.length > 1 && (
          <Button size="sm" variant="secondary" data-tip="Each list item or paragraph becomes its own item" onClick={() => void d.add(d.many)}>
            Add {d.many.length} items
          </Button>
        )}
        <Button size="sm" variant="primary" icon="plus" loading={d.busy} disabled={d.single.length === 0} data-tip={d.single.length === 0 ? "Write a request first" : "Add this as one item"} onClick={() => void d.add(d.single)}>
          Add
        </Button>
      </div>
    </div>
  );
}

/** The dialog (Mod+N, or files dropped on the queue). */
export function InscribeModal() {
  const req = useFoundryView((s) => s.inscribe);
  const close = useFoundryView((s) => s.closeInscribe);
  if (!req.open) return null;
  return <InscribeDialog text={req.text} preset={req.preset} onClose={close} />;
}

function InscribeDialog({ text, preset, onClose }: { text: string; preset: string[]; onClose: () => void }) {
  const d = useInscribeDraft(text, preset);
  const noProject = d.armed.length === 0;
  const submit = async (items: string[]) => {
    if (await d.add(items)) onClose();
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submit(d.single);
    }
  };
  return (
    <Modal title="Inscribe a feature" confirmLabel={preset.length > 1 ? `Add ${preset.length} items` : "Add"} confirmDisabled={noProject || d.single.length === 0} onConfirm={() => void submit(d.single)} onClose={onClose} wide>
      <div className={styles.dialog}>
        {noProject ? (
          <Tablet tone="sunstone" title="Arm a project to start">
            <ArmInline armable={d.armable} />
          </Tablet>
        ) : (
          <div className={styles.dialogRow}>
            <ProjectPick d={d} />
            <Switch checked={d.quick} onChange={d.setQuick} label="Quick" tip="Sonnet writes a short spec instead of Opus" />
          </div>
        )}
        {preset.length > 0 ? (
          <ol className={styles.preset} aria-label="Requests from your files">
            {preset.map((p, i) => (
              <li key={i}>{p.length > 140 ? `${p.slice(0, 140)}…` : p}</li>
            ))}
          </ol>
        ) : (
          <TextArea
            aria-label="Request"
            placeholder="What should be built? Paste a list to add several at once."
            minRows={5}
            maxRows={14}
            value={d.text}
            onChange={(e) => d.setText(e.target.value)}
            onKeyDown={onKey}
            className={styles.field}
          />
        )}
        {preset.length === 0 && d.many.length > 1 && (
          <Tablet tone="ichor" title={`This looks like ${d.many.length} requests`} actions={<Button size="sm" variant="secondary" onClick={() => void submit(d.many)}>Add {d.many.length} items</Button>}>
            Each list item or paragraph becomes its own item.
          </Tablet>
        )}
        <p className={styles.hint}>
          Ctrl+Enter adds the request. Foundry writes a spec first; nothing is built until you approve it.
        </p>
      </div>
    </Modal>
  );
}
