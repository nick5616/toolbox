import { useMemo } from "react";
import { Field } from "@/components/Field";
import { Select } from "@/components/Select";
import { Switch } from "@/components/Switch";
import { TemplateField } from "@/components/TemplateField";
import { BoardsService, type BoardsOptions, type ProjectInfo } from "@/lib/api";
import { useLoadedList } from "./context";
import { bool, str } from "./phase14";
import { registerSteps, parseObject, type StepEditorProps, type StepUI } from "./registry";
import styles from "./phase14.module.css";

// Step editor for "Add to board" (boards), Phase 28 Part B §B2.4: the files
// (and links) of the run become tiles on a chosen board and pass on
// unchanged. parse() keeps unknown fields and never throws.

export type BoardsStepOptions = BoardsOptions;

/** Mirrors modules/boards DefaultOptions() (a Go test pins the JSON). */
export const DEFAULT_BOARDS_STEP: BoardsStepOptions = { boardId: "", boardName: "", palette: false };

export function parseBoardsStep(json: string): BoardsStepOptions {
  const r = parseObject(json);
  const d = DEFAULT_BOARDS_STEP;
  return { ...r, boardId: str(r.boardId, d.boardId), boardName: str(r.boardName, d.boardName), palette: bool(r.palette, d.palette) } as BoardsStepOptions;
}

const NEW = "";

/** The board picker's choices: "a board named…", the boards, and (if it was deleted) the stale choice. */
export function boardOptions(items: readonly ProjectInfo[], loading: boolean, selected: string) {
  const gone = selected !== "" && !loading && !items.some((p) => p.id === selected);
  return [
    { value: NEW, label: loading ? "Loading…" : "A board with the name below" },
    ...(gone ? [{ value: selected, label: "(this board is gone)" }] : []),
    ...items.map((p) => ({ value: p.id, label: p.name || "Untitled board" })),
  ];
}

function Editor({ value, onChange, vars }: StepEditorProps<BoardsStepOptions>) {
  const set = (patch: Partial<BoardsStepOptions>) => onChange({ ...value, ...patch });
  const boards = useLoadedList<ProjectInfo>(() => BoardsService.List());
  const options = useMemo(() => boardOptions(boards.items, boards.loading, value.boardId), [boards.items, boards.loading, value.boardId]);
  return (
    <div className={styles.stack}>
      <Field label="Board" hint="Pictures, videos, sounds, notes and links become tiles on it, below what is there.">
        {(c) => <Select {...c} value={value.boardId} options={options} onChange={(boardId) => set({ boardId })} />}
      </Field>
      {value.boardId === "" ? (
        <TemplateField label="Board name" value={value.boardName} vars={vars} onChange={(boardName) => set({ boardName })} placeholder="Reference" />
      ) : null}
      <Switch checked={value.palette} label="Add colours" tip="Also put a swatch of each picture's main colours on the board" onChange={(palette) => set({ palette })} />
    </div>
  );
}

export const boardsSteps: ReadonlyArray<StepUI<never>> = [
  {
    type: "boards",
    parse: parseBoardsStep,
    Editor,
    params: {
      "/boardId": { label: "Board", hidden: true },
      "/boardName": { label: "Board name", tip: "The board to add to when none is picked: it is found by this name, or made", primary: true },
      "/palette": { label: "Add colours", tip: "Also put a swatch of each picture's main colours on the board" },
    },
  } as unknown as StepUI<never>,
];

registerSteps(boardsSteps);
