/** Saved racks: a menu of them, and saving the one on the bench under a name. */
import { useState } from "react";
import { effect } from "@/blocks/cabinet/registry";
import { Button, MenuButton, TextField, toast } from "@/components";
import { CabinetService, type Cabinet } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import type { Slot } from "../plan";
import { MAX_SLOTS, newSlot } from "../store";
import s from "./Racks.module.css";

const fail = (e: unknown) => toast({ title: toAppError(e).message, tone: "danger" });

export function fromRack(rack: Cabinet.Rack): Slot[] {
  return (rack.slots ?? []).slice(0, MAX_SLOTS).flatMap((x) => {
    if (!effect(x.effect)) return [];
    const params = Object.fromEntries(Object.entries(x.params ?? {}).filter((e): e is [string, number] => typeof e[1] === "number"));
    return [{ ...newSlot(x.effect, { preset: x.preset, params, seed: x.seed }), off: x.off }];
  });
}

export function Racks({ slots, onLoad }: { slots: Slot[]; onLoad(slots: Slot[]): void }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");

  const items = async () => {
    const racks = (await CabinetService.Racks()) ?? [];
    return [
      ...racks.map((r) => ({
        id: r.id,
        label: r.name,
        icon: "layers",
        tip: (r.slots ?? []).map((x) => effect(x.effect)?.name ?? x.effect).join(", then "),
        onSelect: () => {
          const next = fromRack(r);
          if (next.length) onLoad(next);
          else toast({ title: "Nothing in that rack is in the cabinet any more", tone: "warn" });
        },
      })),
      ...racks.map((r) => ({
        id: `del-${r.id}`,
        label: `Forget “${r.name}”`,
        icon: "trash-2",
        onSelect: () => void CabinetService.DeleteRack(r.id).catch(fail),
      })),
    ];
  };

  const save = () => {
    const title = name.trim();
    if (!title) return;
    CabinetService.SaveRack({ id: "", name: title, savedAt: 0, slots: slots.map((x) => ({ ...x })) })
      .then(() => toast({ title: `Saved “${title}”`, tone: "success" }))
      .catch(fail);
    setNaming(false);
    setName("");
  };

  return (
    <div className={s.racks}>
      {naming ? (
        <form
          className={s.form}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setNaming(false);
            }
          }}
        >
          <TextField autoFocus aria-label="Name of the rack" placeholder="Name this rack" value={name} onChange={(e) => setName(e.target.value)} />
          <Button size="sm" type="submit" disabled={!name.trim()}>
            Save
          </Button>
          <Button size="sm" variant="ghost" type="button" onClick={() => setNaming(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <>
          <Button size="sm" variant="ghost" icon="bookmark" data-tip="Keep these effects and their settings under a name" onClick={() => setNaming(true)}>
            Save rack
          </Button>
          <MenuButton size="sm" variant="ghost" label="Racks" icon="layers" emptyLabel="No saved racks yet" items={items} />
        </>
      )}
    </div>
  );
}
