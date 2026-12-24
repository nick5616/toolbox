/** "Show in Explorer" for any file or folder a music tool made or names: one control, one wording. */
import { Icon, toast } from "@/components";
import { LibraryService } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import { revealLabel } from "@/lib/platform";
import s from "./ShowInFolder.module.css";

export function showInFolder(path: string): void {
  void Promise.resolve(LibraryService.RevealPath(path)).catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));
}

/** For a toast or banner that announces a file. */
export const showInFolderAction = (path: string) => ({ label: revealLabel, onClick: () => showInFolder(path) });

/** The folder a path is in ("" when it has none). */
export const folderOf = (path: string): string => path.replace(/[\\/][^\\/]*$/, "");

export interface ShowInFolderProps {
  path: string;
  /** Words to show as the link; none = a folder button. */
  children?: React.ReactNode;
  className?: string;
}

export function ShowInFolder({ path, children, className }: ShowInFolderProps) {
  return (
    <button
      type="button"
      className={`${children ? s.link : s.icon} ${className ?? ""}`}
      aria-label={`${revealLabel}: ${displayPath(path)}`}
      data-tip={`${revealLabel}\n${displayPath(path)}`}
      onClick={(e) => {
        e.stopPropagation();
        showInFolder(path);
      }}
    >
      {children ?? <Icon name="folder-open" size={13} />}
    </button>
  );
}
