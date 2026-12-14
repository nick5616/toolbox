import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, ClickInHost, ConfirmDialog, EmptyState, Field, Icon, MenuButton, Modal, TextField, toast } from "@/components";
import { BoardsService, SettingsService, type ProjectInfo } from "@/lib/api";
import { useToolHandoff } from "@/lib/embed";
import { toAppError } from "@/lib/errors";
import { useLazyThumb } from "@/lib/thumbs";
import type { ToolViewProps } from "../index";
import { Editor } from "./Editor";
import { MODULE_ID, sanitizeBoard, type Doc } from "./model";
import { discardedBoards } from "./useAutosave";
import styles from "./boards.module.css";

const DEFAULT_NAME = "Untitled board";

function fail(title: string, e: unknown): void {
  const err = toAppError(e);
  toast({ title, description: err.hint ? `${err.message} ${err.hint}` : err.message, tone: "danger" });
}

function Thumb({ info }: { info: ProjectInfo }) {
  const [ref, src] = useLazyThumb<HTMLSpanElement>(info.thumb, 320, String(info.updatedAt));
  return (
    <span ref={ref} className={styles.cardThumb}>
      {src ? <img src={src} alt="" draggable={false} /> : <Icon name="layout-grid" size={26} />}
    </span>
  );
}

interface Open {
  info: ProjectInfo;
  doc: Doc;
}

/** Boards: your boards, and the open one. */
export default function BoardsView({ moduleId }: ToolViewProps) {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const [incoming, setIncoming] = useState<{ id: number; paths: string[] } | null>(null);
  const [naming, setNaming] = useState<{ kind: "new" | "rename"; info?: ProjectInfo; name: string } | null>(null);
  const [deleting, setDeleting] = useState<ProjectInfo | null>(null);
  const counter = useRef(0);
  const took = useRef(false);

  const refresh = useCallback(async (): Promise<ProjectInfo[]> => {
    try {
      const list = (await BoardsService.List()) ?? [];
      setProjects(list);
      return list;
    } catch (e) {
      fail("Couldn't load your boards", e);
      return [];
    }
  }, []);

  const remember = useCallback((id: string) => {
    SettingsService.SetModuleState(MODULE_ID, JSON.stringify({ lastProjectId: id })).catch(() => undefined);
  }, []);

  const openBoard = useCallback(
    async (id: string, photos: string[] = []): Promise<boolean> => {
      try {
        const raw = await BoardsService.Get(id);
        const list = await refresh();
        const info = list.find((p) => p.id === id);
        if (!info) throw new Error("This board no longer exists.");
        setOpen({ info, doc: sanitizeBoard(raw) as Doc });
        if (photos.length > 0) setIncoming({ id: ++counter.current, paths: photos });
        remember(id);
        return true;
      } catch (e) {
        fail("Couldn't open the board", e);
        return false;
      }
    },
    [refresh, remember],
  );

  const createBoard = useCallback(
    async (name: string, photos: string[] = []) => {
      try {
        const info = await BoardsService.Create(name);
        await openBoard(info.id, photos);
      } catch (e) {
        fail("Couldn't make the board", e);
      }
    },
    [openBoard],
  );

  // Files dropped or sent here: onto the open board, or onto a new one.
  useToolHandoff(moduleId, (h) => {
    took.current = true;
    if (h.project?.id) void openBoard(h.project.id, h.inputs);
    else if (h.inputs.length > 0) {
      if (open) setIncoming({ id: ++counter.current, paths: h.inputs });
      else void createBoard(DEFAULT_NAME, h.inputs);
    }
  });

  // First load: the list, and the board that was open last time.
  useEffect(() => {
    let off = false;
    void (async () => {
      const list = await refresh();
      let last = "";
      try {
        const raw = await SettingsService.ModuleState(MODULE_ID);
        if (raw) last = (JSON.parse(raw) as { lastProjectId?: string }).lastProjectId ?? "";
      } catch {
        // No saved state.
      }
      if (off) return;
      setLoaded(true);
      if (!took.current && last && list.some((p) => p.id === last)) await openBoard(last);
    })();
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onInfo = useCallback((info: ProjectInfo) => {
    setProjects((cur) => (cur.some((p) => p.id === info.id) ? cur.map((p) => (p.id === info.id ? info : p)) : [info, ...cur]));
  }, []);

  const duplicate = async (info: ProjectInfo) => {
    try {
      await BoardsService.Duplicate(info.id);
      await refresh();
      toast({ title: "Duplicated", description: info.name, tone: "success" });
    } catch (e) {
      fail("Couldn't duplicate", e);
    }
  };

  const confirmName = async () => {
    if (!naming) return;
    const { kind, info } = naming;
    const name = naming.name.trim();
    setNaming(null);
    if (!name) return;
    if (kind === "new") {
      await createBoard(name);
      return;
    }
    if (!info || name === info.name) return;
    try {
      const doc = await BoardsService.Get(info.id);
      await BoardsService.Save(info.id, name, doc);
      await refresh();
    } catch (e) {
      fail("Couldn't rename", e);
    }
  };

  const remove = async () => {
    const info = deleting;
    if (!info) return;
    setDeleting(null);
    discardedBoards.add(info.id);
    try {
      await BoardsService.Delete(info.id);
      await refresh();
    } catch (e) {
      discardedBoards.delete(info.id);
      fail("Couldn't delete", e);
    }
  };

  if (open) {
    return (
      <ClickInHost className={styles.view}>
        <Editor
          key={open.info.id}
          project={open.info}
          initialDoc={open.doc}
          incoming={incoming}
          onClose={() => {
            setOpen(null);
            void refresh();
          }}
          onInfo={onInfo}
        />
      </ClickInHost>
    );
  }

  return (
    <ClickInHost className={styles.view}>
      <div className={styles.list}>
        {projects.length > 0 ? (
          <div className={styles.listHead}>
            <Button variant="primary" icon="plus" data-tip="Start a new board" onClick={() => setNaming({ kind: "new", name: DEFAULT_NAME })}>
              New board
            </Button>
          </div>
        ) : null}
        {projects.length > 0 ? (
          <div className={styles.cards} role="list" aria-label="Boards">
            {projects.map((p) => (
              <div key={p.id} role="listitem" className={styles.card}>
                <button type="button" className={styles.cardOpen} aria-label={`Open ${p.name}`} data-tip="Open this board" onClick={() => void openBoard(p.id)}>
                  <Thumb info={p} />
                  <span className={styles.cardName}>{p.name}</span>
                  <span className={styles.cardMeta}>
                    {p.items} {p.items === 1 ? "tile" : "tiles"}
                    {p.missing > 0 ? (
                      <Badge tone="warn" mono tip="Some pictures or notes were moved or deleted; open the board to see which">
                        {p.missing} missing
                      </Badge>
                    ) : null}
                  </span>
                </button>
                <span className={styles.cardMenu}>
                  <MenuButton
                    size="sm"
                    variant="ghost"
                    icon="ellipsis"
                    label={`More actions for ${p.name}`}
                    data-tip="Rename, duplicate or delete this board"
                    items={() => [
                      { id: "rename", label: "Rename…", icon: "pencil", tip: "Change the name of this board", onSelect: () => setNaming({ kind: "rename", info: p, name: p.name }) },
                      { id: "duplicate", label: "Duplicate", icon: "copy", tip: "Make a copy to try things on", onSelect: () => void duplicate(p) },
                      { id: "delete", label: "Delete…", icon: "trash-2", tip: "Remove this board; your pictures and notes are not touched", onSelect: () => setDeleting(p) },
                    ]}
                  />
                </span>
              </div>
            ))}
          </div>
        ) : loaded ? (
          <div className={styles.emptyWrap}>
            <EmptyState
              icon="layout-grid"
              title="Make your first board"
              body="Pin pictures, colours, links, sounds and notes on an endless canvas, group them and join them with arrows. Export a board as one picture."
              action={
                <Button variant="primary" icon="plus" data-tip="Start a new board" onClick={() => setNaming({ kind: "new", name: DEFAULT_NAME })}>
                  New board
                </Button>
              }
            />
          </div>
        ) : null}
      </div>

      {naming ? (
        <Modal title={naming.kind === "new" ? "New board" : "Rename board"} confirmLabel={naming.kind === "new" ? "Create" : "Rename"} confirmDisabled={!naming.name.trim()} onConfirm={() => void confirmName()} onClose={() => setNaming(null)}>
          <Field label="Name">
            {(c) => <TextField {...c} autoFocus data-tip="What to call this board (up to 80 characters)" value={naming.name} maxLength={80} onChange={(e) => setNaming({ ...naming, name: e.target.value })} />}
          </Field>
        </Modal>
      ) : null}
      <ConfirmDialog
        open={!!deleting}
        title="Delete this board?"
        body={deleting ? `"${deleting.name}" will be deleted. The pictures and notes on it are not touched.` : undefined}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(null)}
      />
    </ClickInHost>
  );
}
