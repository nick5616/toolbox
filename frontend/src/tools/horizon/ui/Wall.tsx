/** Every piece as a little scroll on the wall. */
import { useCallback, useEffect, useState } from "react";
import { Button, ConfirmDialog, IconButton, toast } from "@/components";
import { cx } from "@/components/cx";
import { HorizonService, type ProjectInfo } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useLazyThumb } from "@/lib/thumbs";
import type { Session } from "../session";
import { useHorizon } from "../store";
import s from "./horizon.module.css";

function Hung({ info, open, rename, copy, remove, on }: { info: ProjectInfo; on: boolean; open(): void; rename(name: string): void; copy(): void; remove(): void }) {
  const [ref, src] = useLazyThumb<HTMLLIElement>(info.thumb, 320, String(info.updatedAt));
  const [name, setName] = useState(info.name);
  useEffect(() => setName(info.name), [info.name]);
  return (
    <li className={cx(s.hung, on && s.hungOn)} ref={ref}>
      <button type="button" className={s.hungPicture} onClick={open} aria-label={`Open ${info.name}`}>
        {src && <img src={src} alt="" />}
      </button>
      <div className={s.row}>
        <input
          className={s.name}
          aria-label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== info.name && rename(name.trim())}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        <IconButton size="sm" icon="copy" label="Duplicate" onClick={copy} />
        <IconButton size="sm" icon="x" label="Delete" onClick={remove} />
      </div>
      {info.missing ? <span className={s.line}>Some of its sounds have moved. Open it to relink them.</span> : null}
    </li>
  );
}

export function Wall({ session }: { session: Session }) {
  const [list, setList] = useState<ProjectInfo[] | null>(null);
  const [doomed, setDoomed] = useState<ProjectInfo | null>(null);
  const current = useHorizon((x) => x.projectId);
  const close = () => useHorizon.getState().set({ overlay: null });

  const load = useCallback(async () => {
    try {
      await session.flush();
      setList((await HorizonService.List()) ?? []);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
      setList([]);
    }
  }, [session]);
  useEffect(() => void load(), [load]);

  const act = async (f: () => Promise<unknown>) => {
    try {
      await f();
      await load();
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };

  return (
    <div className={s.sheet} role="region" aria-label="Your pieces" data-scrolls="">
      <div className={s.sheetHead}>
        <h2>On the wall</h2>
        <Button size="sm" icon="plus" onClick={() => void session.newPiece()}>
          New silk
        </Button>
        <IconButton icon="x" label="Back to the painting" onClick={close} />
      </div>
      {list && !list.length && <p>Nothing hung yet. A piece hangs here as soon as it has a sound or a horizon.</p>}
      <ul className={s.wall} style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {list?.map((info) => (
          <Hung
            key={info.id}
            info={info}
            on={info.id === current}
            open={() => void session.openPiece(info.id, true).then(close)}
            rename={(name) =>
              void act(async () => {
                if (info.id === current) {
                  useHorizon.getState().set({ name });
                  await session.flush();
                } else {
                  await HorizonService.Save(info.id, name, await HorizonService.Get(info.id));
                }
              })
            }
            copy={() => void act(() => HorizonService.Duplicate(info.id))}
            remove={() => setDoomed(info)}
          />
        ))}
      </ul>
      <ConfirmDialog
        open={doomed !== null}
        title={`Take down “${doomed?.name ?? ""}”?`}
        body="The piece goes. Its sounds and anything you exported stay."
        confirmLabel="Delete piece"
        tone="danger"
        onCancel={() => setDoomed(null)}
        onConfirm={() => {
          const d = doomed;
          setDoomed(null);
          if (!d) return;
          void act(async () => {
            if (d.id === current) await session.newPiece();
            await HorizonService.Delete(d.id);
          });
        }}
      />
    </div>
  );
}
